import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { useFilesStore } from "@/store/files.store";
import { FileRecord, FolderRecord, QuotaStats, TransferSession, FileKind } from "@/types";
import { useTransferStore } from "@/store/transfer.store";
import { getAccessToken } from "@/lib/api-client";
import toast from "react-hot-toast";

const MAX_UPLOAD_LIMIT_BYTES = 100 * 1024 * 1024; // 100MB

/**
 * Calculates optimal chunk size based on file size:
 * - S3/R2 requires min 5MB per part (except last part)
 * - Maximum parts allowed by S3 is 10,000
 * - Scaling chunks reduces TCP/TLS handshake latency and dramatically boosts throughput:
 *   - <= 50 MB: 5 MB (1–10 parts)
 *   - 50 MB – 500 MB: 10 MB (5–50 parts)
 *   - 500 MB – 2 GB: 25 MB (20–80 parts)
 *   - 2 GB – 10 GB: 50 MB (40–200 parts)
 *   - > 10 GB: 100 MB (stays well below 1,000 parts)
 */
export function getOptimalChunkSize(fileSizeBytes: number): number {
  const MB = 1024 * 1024;
  if (fileSizeBytes <= 50 * MB) {
    return 5 * MB;
  }
  if (fileSizeBytes <= 500 * MB) {
    return 10 * MB;
  }
  if (fileSizeBytes <= 2 * 1024 * MB) {
    return 25 * MB;
  }
  if (fileSizeBytes <= 10 * 1024 * MB) {
    return 50 * MB;
  }
  return 100 * MB;
}

// Map to hold references to active upload objects
interface ActiveUpload {
  file: File;
  abortController: AbortController;
  folderId?: string | null;
}

export const activeUploadsRegistry = new Map<string, ActiveUpload>();

export function pauseUpload(txId: string) {
  const active = activeUploadsRegistry.get(txId);
  if (active) {
    active.abortController.abort();
  }
  useTransferStore.getState().updateTransfer(txId, { status: "paused" });
}

export function cancelUpload(txId: string) {
  const active = activeUploadsRegistry.get(txId);
  if (active) {
    active.abortController.abort();
    activeUploadsRegistry.delete(txId);
    useTransferStore.getState().updateTransfer(txId, { status: "failed" });
  }
}

function uploadChunkViaXhr(
  url: string,
  body: Blob,
  contentType: string,
  signal: AbortSignal,
  onProgress?: (loadedBytes: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      return reject(new DOMException("Aborted", "AbortError"));
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    xhr.open("PUT", url, true);
    xhr.setRequestHeader("Content-Type", contentType);

    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress(e.loaded);
        }
      };
    }

    xhr.onload = () => {
      signal.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        const rawEtag = xhr.getResponseHeader("ETag") || xhr.getResponseHeader("etag") || "";
        resolve(rawEtag.replace(/"/g, ""));
      } else {
        reject(new Error(`Chunk upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Network transmission error during chunk upload."));
    };

    xhr.ontimeout = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Chunk upload timed out."));
    };

    xhr.send(body);
  });
}

export async function resumeUpload(txId: string, file?: File) {
  const store = useTransferStore.getState();
  const tx = store.transfers.find((t) => t.id === txId);
  if (!tx || (tx.status !== "paused" && tx.status !== "failed")) return;

  let fileObj = activeUploadsRegistry.get(txId)?.file || file;
  if (!fileObj) {
    const input = document.createElement("input");
    input.type = "file";
    input.onchange = async (e: any) => {
      const selectedFile = e.target.files?.[0];
      if (selectedFile && selectedFile.name === tx.fileName && selectedFile.size === tx.sizeBytes) {
        resumeUpload(txId, selectedFile);
      } else {
        toast.error("Please select the correct file to resume the upload session.");
      }
    };
    input.click();
    return;
  }

  const abortController = new AbortController();
  activeUploadsRegistry.set(txId, { file: fileObj, abortController, folderId: tx.folderId });

  store.updateTransfer(txId, { status: "active" });

  const appendLog = (msg: string, level: "info" | "warn" | "error" = "info") => {
    const currentTx = useTransferStore.getState().transfers.find((t) => t.id === txId);
    if (!currentTx) return;
    useTransferStore.getState().updateTransfer(txId, {
      logs: [
        ...currentTx.logs,
        {
          id: Math.random().toString(),
          timestamp: new Date().toISOString(),
          level,
          message: msg,
        },
      ],
    });
  };

  appendLog("Resuming upload session.");

  const activePartSize = tx.chunkSize || getOptimalChunkSize(fileObj.size);

  if (tx.sizeBytes <= activePartSize) {
    try {
      const session = await apiClient("/api/v1/files/upload-session", {
        method: "POST",
        body: JSON.stringify({
          filename: fileObj.name,
          file_size: fileObj.size,
          content_type: getResolvedMimeType(fileObj),
          folder_id: tx.folderId || undefined,
        }),
        signal: abortController.signal,
      });

      const { file_id, upload_url } = session;
      store.updateTransfer(txId, {
        fileId: file_id,
        chunks: [{ index: 0, status: "uploading", retries: 0 }],
      });

      const uploadResponse = await fetch(upload_url, {
        method: "PUT",
        headers: {
          "Content-Type": getResolvedMimeType(fileObj),
        },
        body: fileObj,
        signal: abortController.signal,
      });

      if (!uploadResponse.ok) throw new Error("Upload failed");

      await apiClient(`/api/v1/files/${file_id}/complete`, {
        method: "POST",
        signal: abortController.signal,
      });

      store.updateTransfer(txId, {
        status: "completed",
        transferredBytes: fileObj.size,
        completedAt: new Date().toISOString(),
        chunks: [{ index: 0, status: "complete", retries: 0 }],
      });
      appendLog("Upload completed successfully.");
    } catch (err: any) {
      if (err.name === "AbortError") {
        appendLog("Upload paused.");
      } else {
        store.updateTransfer(txId, { status: "failed" });
        appendLog(`Upload failed: ${err.message}`, "error");
      }
    }
    return;
  }

  // --- MULTIPART RESUME FLOW ---
  try {
    const fileId = tx.fileId;
    const uploadId = tx.uploadId;
    const totalParts = tx.totalChunks;
    const etags = tx.etags || [];
    const partUrls = tx.partUrls || [];

    // Determine which parts still need uploading
    const pendingPartNumbers = partUrls
      .filter((_, idx) => !etags[idx])
      .map((p) => p.part_number);

    // Refresh presigned URLs for pending parts (old ones may have expired)
    let freshPartUrls = partUrls;
    if (pendingPartNumbers.length > 0) {
      try {
        appendLog("Refreshing expired presigned URLs for pending parts.");
        const refreshed = await apiClient(`/api/v1/files/${fileId}/refresh-part-urls`, {
          method: "POST",
          body: JSON.stringify({
            upload_id: uploadId,
            part_numbers: pendingPartNumbers,
          }),
          signal: abortController.signal,
        });
        // Merge fresh URLs into the existing partUrls array
        const refreshedMap = new Map<number, string>();
        for (const p of refreshed.part_urls) {
          refreshedMap.set(p.part_number, p.url);
        }
        freshPartUrls = partUrls.map((p) => ({
          part_number: p.part_number,
          url: refreshedMap.get(p.part_number) || p.url,
        }));
        // Update store with fresh URLs
        store.updateTransfer(txId, { partUrls: freshPartUrls });
      } catch (refreshErr: any) {
        if (refreshErr.name !== "AbortError") {
          store.updateTransfer(txId, { status: "failed" });
          appendLog(`Failed to refresh URLs: ${refreshErr.message}`, "error");
          activeUploadsRegistry.delete(txId);
        }
        return;
      }
    }

    if (!fileId || !uploadId) {
      throw new Error("Missing session identifiers to resume multipart upload.");
    }

    const speedHistory: { t: number; bytesPerSecond: number }[] = [];
    let currentTransferredBytes = 0;

    // Synchronize progress with already uploaded chunks
    const initialChunks = tx.chunks.map((chk, idx) => {
      if (etags[idx]) {
        currentTransferredBytes += (idx === totalParts - 1) ? (fileObj.size - idx * activePartSize) : activePartSize;
        return { index: idx, status: "complete" as const, retries: 0 };
      }
      return { index: idx, status: "pending" as const, retries: 0 };
    });

    store.updateTransfer(txId, { chunks: initialChunks, transferredBytes: currentTransferredBytes });

    const uploadPromises = freshPartUrls.map(async (part) => {
      const idx = part.part_number - 1;
      if (etags[idx]) {
        return { part_number: part.part_number, etag: etags[idx] };
      }

      const start = idx * activePartSize;
      const end = Math.min(start + activePartSize, fileObj.size);
      const chunk = fileObj.slice(start, end);
      const chunkSize = end - start;

      const txLatest = useTransferStore.getState().transfers.find((t) => t.id === txId);
      if (txLatest) {
        const currentChunks = [...txLatest.chunks];
        currentChunks[idx] = { index: idx, status: "uploading", retries: 0 };
        store.updateTransfer(txId, { chunks: currentChunks });
      }

      const startTime = Date.now();
      const etag = await uploadChunkViaXhr(
        part.url,
        chunk,
        fileObj.type || "application/octet-stream",
        abortController.signal
      );

      const durationSec = (Date.now() - startTime) / 1000 || 1;
      const speed = chunkSize / durationSec;

      currentTransferredBytes += chunkSize;
      const txUp = useTransferStore.getState().transfers.find((t) => t.id === txId);
      if (txUp) {
        const currentChunks = [...txUp.chunks];
        currentChunks[idx] = { index: idx, status: "complete", retries: 0 };
        
        const newEtags = [...(txUp.etags || [])];
        newEtags[idx] = etag;

        speedHistory.push({ t: speedHistory.length + 1, bytesPerSecond: speed });
        const avgSpeed = speedHistory.reduce((acc, curr) => acc + curr.bytesPerSecond, 0) / speedHistory.length;
        const remainingBytes = fileObj.size - currentTransferredBytes;
        const eta = avgSpeed > 0 ? Math.ceil(remainingBytes / avgSpeed) : null;

        store.updateTransfer(txId, {
          chunks: currentChunks,
          etags: newEtags,
          transferredBytes: Math.min(currentTransferredBytes, fileObj.size),
          speedBytesPerSecond: avgSpeed,
          etaSeconds: eta,
          logs: [
            ...txUp.logs,
            {
              id: Math.random().toString(),
              timestamp: new Date().toISOString(),
              level: "info",
              message: `Part #${part.part_number} uploaded successfully.`,
            },
          ],
        });
      }

      return {
        part_number: part.part_number,
        etag: etag,
      };
    });

    const completedParts = await Promise.all(uploadPromises);

    appendLog("Assembling parts and validating signature integrity.");
    store.updateTransfer(txId, { status: "ASSEMBLING" });
    await apiClient(`/api/v1/files/${fileId}/complete-multipart`, {
      method: "POST",
      body: JSON.stringify({
        upload_id: uploadId,
        parts: completedParts.sort((a, b) => a.part_number - b.part_number),
      }),
      signal: abortController.signal,
    });

    store.updateTransfer(txId, {
      status: "COMPLETED",
      completedAt: new Date().toISOString(),
    });
    appendLog("Multipart upload successfully completed.");
    activeUploadsRegistry.delete(txId);
  } catch (err: any) {
    if (err.name === "AbortError") {
      appendLog("Upload paused.");
    } else {
      store.updateTransfer(txId, { status: "failed" });
      appendLog(`Upload failed: ${err.message}`, "error");
      activeUploadsRegistry.delete(txId);
    }
  }
}

function determineFileKind(contentType: string): FileKind {
  const mime = contentType.toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (
    mime.startsWith("text/") ||
    mime.includes("javascript") ||
    mime.includes("json") ||
    mime.includes("typescript") ||
    mime.includes("html") ||
    mime.includes("css") ||
    mime.includes("xml") ||
    mime.includes("yaml") ||
    mime.includes("sql") ||
    mime.includes("python") ||
    mime.includes("shell") ||
    mime.includes("wasm") ||
    mime.includes("toml") ||
    mime.includes("graphql")
  ) {
    return "code";
  }
  if (
    mime.includes("pdf") ||
    mime.includes("msword") ||
    mime.includes("wordprocessing") ||
    mime.includes("officedocument") ||
    mime.includes("iwork") ||
    mime.includes("pages") ||
    mime.includes("numbers") ||
    mime.includes("keynote") ||
    mime.includes("epub") ||
    mime.includes("rtf")
  ) {
    return "document";
  }
  if (
    mime.includes("zip") ||
    mime.includes("x-tar") ||
    mime.includes("gzip") ||
    mime.includes("rar") ||
    mime.includes("7z") ||
    mime.includes("bzip2") ||
    mime.includes("apple-diskimage")
  ) {
    return "archive";
  }
  if (
    mime.includes("csv") ||
    mime.includes("excel") ||
    mime.includes("spreadsheet") ||
    mime.includes("parquet") ||
    mime.includes("sqlite") ||
    (mime.includes("octet-stream") && mime.endsWith("db"))
  ) {
    return "dataset";
  }
  return "other";
}

function getThumbnailColor(kind: FileKind): string {
  switch (kind) {
    case "image":
      return "#4CB782";
    case "video":
      return "#E5484D";
    case "audio":
      return "#FFC53D";
    case "document":
      return "#FF6A00";
    case "code":
      return "#5E9DD2";
    case "archive":
      return "#8A8F98";
    case "dataset":
      return "#10B981";
    default:
      return "#857C72";
  }
}

export function mapBackendFileToFrontend(f: any): FileRecord {
  const kind = determineFileKind(f.content_type || "");
  return {
    id: f.id,
    name: f.filename,
    description: f.description || undefined,
    kind,
    sizeBytes: parseInt(f.file_size || "0", 10),
    mimeType: f.content_type,
    providerId: (f.storage_provider as any) || "local",
    uploadedAt: f.created_at,
    updatedAt: f.updated_at,
    ownerName: "Me",
    ownerAvatar: "ME",
    checksum: f.storage_key || "",
    downloads: f.downloads || 0,
    shared: !!f.is_public,
    starred: false,
    tags: Array.isArray(f.tags) ? f.tags : [],
    path: f.storage_key,
    thumbnailColor: getThumbnailColor(kind),
    status: f.status || "READY",
    folderId: f.folder_id || undefined,
    thumbnailUrl: f.thumbnail_url || undefined,
    chunkCount: f.chunk_count || 1,
    uploadDurationMs: f.upload_duration_ms || 0,
    transferSpeedBps: f.transfer_speed_bps || 0,
  };
}

export function useFiles(params: {
  folderId?: string | null;
  search?: string;
  sortBy?: "name" | "size" | "date";
  sortDirection?: "asc" | "desc";
  cursor?: string;
  limit?: number;
  isPublic?: boolean;
}) {
  return useQuery<{ files: FileRecord[]; next_cursor?: string }>({
    queryKey: ["files", params],
    queryFn: async () => {
      const query = new URLSearchParams();
      if (params.folderId === null) {
        query.append("folder_id", "root");
      } else if (params.folderId !== undefined) {
        query.append("folder_id", params.folderId);
      }
      if (params.search) query.append("q", params.search);
      if (params.sortBy) query.append("sort_by", params.sortBy);
      if (params.sortDirection) query.append("sort_dir", params.sortDirection);
      if (params.cursor) query.append("cursor", params.cursor);
      if (params.limit) query.append("limit", String(params.limit));
      if (params.isPublic !== undefined) query.append("is_public", String(params.isPublic));

      const data = await apiClient(`/api/v1/files?${query.toString()}`);
      
      const filesList = Array.isArray(data.files)
        ? data.files.map(mapBackendFileToFrontend)
        : [];

      return {
        files: filesList,
        next_cursor: data.pagination?.next_cursor || undefined,
      };
    },
    enabled: typeof window !== "undefined" ? !!getAccessToken() : true,
    refetchInterval: (query) => {
      const files = query.state.data?.files;
      const hasPending = files?.some((f: any) => f.status === "PENDING_SCAN");
      return hasPending ? 2000 : false;
    },
  });
}

export function useFile(id: string) {
  return useQuery<FileRecord>({
    queryKey: ["files", id],
    queryFn: async () => {
      const data = await apiClient(`/api/v1/files/${id}`);
      return mapBackendFileToFrontend(data.file);
    },
    enabled: !!id,
  });
}

export async function resolveFileForTransfer(transfer: TransferSession): Promise<FileRecord | null> {
  if (transfer.fileId) {
    try {
      const data = await apiClient(`/api/v1/files/${transfer.fileId}`);
      if (data?.file) return mapBackendFileToFrontend(data.file);
    } catch {
      // fallback to query by name
    }
  }

  try {
    const data = await apiClient(`/api/v1/files?q=${encodeURIComponent(transfer.fileName)}`);
    const files = Array.isArray(data?.files) ? data.files.map(mapBackendFileToFrontend) : [];
    const matched = files.find((f: FileRecord) => f.name === transfer.fileName);
    if (matched) {
      useTransferStore.getState().updateTransfer(transfer.id, { fileId: matched.id });
      return matched;
    }
  } catch (e) {
    console.error("Failed to resolve file for transfer", e);
  }
  return null;
}

export function useFileHistory(id: string) {
  return useQuery<any[]>({
    queryKey: ["files", id, "history"],
    queryFn: async () => {
      return [];
    },
    enabled: !!id,
  });
}

export function useFileImageBlob(fileId: string, enabled: boolean = true) {
  return useQuery({
    queryKey: ["file-thumbnail-blob", fileId],
    queryFn: async () => {
      const token = getAccessToken();
      const headers: Record<string, string> = { Accept: "image/*" };
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
      let res = await fetch(`/api/v1/files/${fileId}/thumbnail`, { headers });
      if (!res.ok) {
        // Fallback for visual files: attempt inline download stream
        res = await fetch(`/api/v1/files/${fileId}/download?inline=true`, { headers });
      }
      if (!res.ok) {
        return null;
      }
      const blob = await res.blob();
      return URL.createObjectURL(blob);
    },
    enabled: enabled && !!fileId,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

export function useFolders(parentId?: string | null) {
  return useQuery<FolderRecord[]>({
    queryKey: ["folders", parentId],
    queryFn: async () => {
      const query = parentId ? `?parent_id=${parentId}` : "";
      const data = await apiClient(`/api/v1/folders${query}`);
      if (Array.isArray(data.folders)) {
        return data.folders;
      }
      return [];
    },
  });
}

export function useFoldersFlat() {
  return useQuery<FolderRecord[]>({
    queryKey: ["folders", "flat"],
    queryFn: async () => {
      const data = await apiClient("/api/v1/folders?flat=true");
      if (Array.isArray(data.folders)) {
        return data.folders;
      }
      return [];
    },
    enabled: typeof window !== "undefined" ? !!getAccessToken() : true,
  });
}

export function useQuota() {
  return useQuery<QuotaStats>({
    queryKey: ["quota"],
    queryFn: async () => {
      return apiClient("/api/v1/me/quota");
    },
    enabled: typeof window !== "undefined" ? !!getAccessToken() : true,
  });
}

export function useCreateFolderMutation(currentParentId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      name,
      parentId,
    }: {
      name: string;
      parentId?: string | null;
    }) => {
      return apiClient("/api/v1/folders", {
        method: "POST",
        body: JSON.stringify({ name, parent_id: parentId || undefined }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["folders", currentParentId] });
      queryClient.invalidateQueries({ queryKey: ["folders", "flat"] });
    },
  });
}

export function useMoveFolderMutation(currentParentId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      parentId,
    }: {
      id: string;
      parentId: string | null;
    }) => {
      return apiClient(`/api/v1/folders/${id}/move`, {
        method: "PUT",
        body: JSON.stringify({ parent_id: parentId }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["folders"] });
      queryClient.invalidateQueries({ queryKey: ["folders", "flat"] });
      queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

export function useRenameFolderMutation(currentParentId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      return apiClient(`/api/v1/folders/${id}/rename`, {
        method: "PUT",
        body: JSON.stringify({ name }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["folders", currentParentId] });
      queryClient.invalidateQueries({ queryKey: ["folders", "flat"] });
    },
  });
}

export function useDeleteFolderMutation(currentParentId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      return apiClient(`/api/v1/folders/${id}`, {
        method: "DELETE",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["folders", currentParentId] });
      queryClient.invalidateQueries({ queryKey: ["folders", "flat"] });
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["quota"] });
    },
  });
}

export function useMoveFileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      folderId,
    }: {
      id: string;
      folderId: string | null;
    }) => {
      return apiClient(`/api/v1/files/${id}/move`, {
        method: "PUT",
        body: JSON.stringify({ folder_id: folderId }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

export function useToggleShareMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, isPublic }: { id: string; isPublic: boolean }) => {
      return apiClient(`/api/v1/files/${id}/share`, {
        method: "PATCH",
        body: JSON.stringify({ is_public: isPublic }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

export function useToggleFolderShareMutation(currentParentId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, isPublic }: { id: string; isPublic: boolean }) => {
      return apiClient(`/api/v1/folders/${id}/share`, {
        method: "PATCH",
        body: JSON.stringify({ is_public: isPublic }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["folders"] });
      queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

export function useDeleteFileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      return apiClient(`/api/v1/files/${id}`, {
        method: "DELETE",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["quota"] });
    },
  });
}

export function useRenameFileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, filename }: { id: string; filename: string }) => {
      return apiClient(`/api/v1/files/${id}/rename`, {
        method: "PUT",
        body: JSON.stringify({ filename }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

export function useUpdateFileDescriptionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, description }: { id: string; description: string }) => {
      return apiClient(`/api/v1/files/${id}/description`, {
        method: "PATCH",
        body: JSON.stringify({ description }),
      });
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["file", variables.id] });
    },
  });
}

async function validateFileSignature(file: File) {
  const name = file.name.toLowerCase();
  const ext = name.includes(".") ? name.split(".").pop() || "" : "";

  // Always allow standard documents, spreadsheets, text, code, media, archives
  const standardExts = new Set([
    "xlsx", "xls", "docx", "doc", "pptx", "ppt", "csv", "tsv", "txt", "md",
    "pdf", "png", "jpg", "jpeg", "webp", "gif", "svg", "heic", "heif", "avif",
    "mp4", "mov", "webm", "mkv", "mp3", "wav", "zip", "tar", "gz", "7z", "rar",
    "json", "xml", "yaml", "yml", "js", "ts", "tsx", "jsx", "py", "go", "sql", "apk"
  ]);

  if (standardExts.has(ext)) {
    return;
  }

  // Fallback signature check for remaining unknown types
  try {
    const header = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = reject;
      reader.readAsArrayBuffer(file.slice(0, 512));
    });

    const getMime = (bytes: Uint8Array) => {
      if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
      if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
      if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
      if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return "application/pdf";
      if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "application/zip";
      return "";
    };

    const detected = getMime(header);
    const declared = (file.type || "").toLowerCase();

    if (detected && declared && detected !== declared) {
      if (detected === "application/zip") {
        return;
      }
      throw new Error("Extension spoofing detected! Upload rejected.");
    }
  } catch {
    // If signature check fails to read, do not block valid file upload
  }
}

export async function computeSHA256(file: File): Promise<string> {
  try {
    if (typeof window === "undefined" || !window.crypto || !window.crypto.subtle) {
      return "";
    }
    if (file.size <= 32 * 1024 * 1024) {
      const buffer = await file.arrayBuffer();
      const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    const head = await file.slice(0, 4 * 1024 * 1024).arrayBuffer();
    const tail = await file.slice(file.size - 4 * 1024 * 1024).arrayBuffer();
    const combined = new Uint8Array(head.byteLength + tail.byteLength);
    combined.set(new Uint8Array(head), 0);
    combined.set(new Uint8Array(tail), head.byteLength);
    const hashBuffer = await crypto.subtle.digest("SHA-256", combined);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return "";
  }
}

export async function checkFileConflicts(
  filenames: string[],
  folderId?: string | null
): Promise<Array<{ filename: string; existing_file: any }>> {
  const normalizedFolderId = !folderId || folderId === "root" ? undefined : folderId;
  try {
    const res = (await apiClient("/api/v1/files/check-conflicts", {
      method: "POST",
      body: JSON.stringify({
        filenames,
        folder_id: normalizedFolderId,
      }),
    })) as { conflicts?: Array<{ filename: string; existing_file: any }> };
    return res.conflicts || [];
  } catch (err) {
    console.error("Conflict preflight check error:", err);
    return [];
  }
}

export function useUploadFileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      file,
      folderId,
      tags,
      conflictAction,
      contentHash,
      customTxId,
    }: {
      file: File;
      folderId?: string | null;
      tags?: string[];
      conflictAction?: "replace" | "keep_both";
      contentHash?: string;
      customTxId?: string;
    }) => {
      // Dynamically fetch quota limits from query cache, fallback to default limit (100MB)
      const quota = queryClient.getQueryData<QuotaStats>(["quota"]);
      const maxFileSizeBytes = quota?.max_file_size_bytes || MAX_UPLOAD_LIMIT_BYTES;
      const maxFileSizeMb = Math.round(maxFileSizeBytes / (1024 * 1024));

      if (file.size > maxFileSizeBytes) {
        throw new Error(`File exceeds maximum allowed size of ${maxFileSizeMb}MB`);
      }

      // Block only dangerous executable payloads (allow shell scripts, dev configs, etc.)
      const unsupportedExtensions = /\.(exe|bat|cmd|com|msi|scr|pif|vbs|wsf)$/i;
      if (unsupportedExtensions.test(file.name)) {
        throw new Error("Unsupported file type. Windows/DOS executables are not allowed.");
      }

      await validateFileSignature(file);

      // Compute SHA-256 hash for deduplication
      const hash = contentHash || (await computeSHA256(file));

      const txId = customTxId || Math.random().toString(36).substring(7);
      const optimalChunkSize = getOptimalChunkSize(file.size);
      const totalParts = file.size <= optimalChunkSize ? 1 : Math.ceil(file.size / optimalChunkSize);

      const newTx: TransferSession = {
        id: txId,
        fileName: file.name,
        fileId: "",
        direction: "upload",
        status: "active",
        providerId: "r2",
        sizeBytes: file.size,
        transferredBytes: 0,
        speedBytesPerSecond: 0,
        etaSeconds: null,
        retryCount: 0,
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        chunkSize: file.size <= optimalChunkSize ? file.size : optimalChunkSize,
        totalChunks: totalParts,
        chunks: file.size <= optimalChunkSize
          ? [{ index: 0, status: "pending", retries: 0 }]
          : Array.from({ length: totalParts }, (_, i) => ({ index: i, status: "pending", retries: 0 })),
        logs: [{ id: Math.random().toString(), timestamp: new Date().toISOString(), level: "info", message: "Upload session initialized." }],
        speedHistory: [],
        initiatedBy: "Me",
        etags: [],
        partUrls: [],
        folderId,
      };

      const existingTx = useTransferStore.getState().transfers.find((t) => t.id === txId);
      if (existingTx) {
        useTransferStore.getState().updateTransfer(txId, {
          ...newTx,
          status: "active",
          logs: [
            ...(existingTx.logs || []),
            {
              id: Math.random().toString(),
              timestamp: new Date().toISOString(),
              level: "info",
              message: "Upload session activated.",
            },
          ],
        });
      } else {
        useTransferStore.getState().addTransfer(newTx);
      }

      const abortController = new AbortController();
      activeUploadsRegistry.set(txId, { file, abortController, folderId });

      const appendLog = (msg: string, level: "info" | "warn" | "error" = "info") => {
        const tx = useTransferStore.getState().transfers.find((t) => t.id === txId);
        if (!tx) return;
        useTransferStore.getState().updateTransfer(txId, {
          logs: [...tx.logs, { id: Math.random().toString(), timestamp: new Date().toISOString(), level, message: msg }],
        });
      };

      if (file.size <= optimalChunkSize) {
        try {
          appendLog("Initiating single-part upload session.");
          const session = await apiClient("/api/v1/files/upload-session", {
            method: "POST",
            body: JSON.stringify({
              filename: file.name,
              file_size: file.size,
              content_type: file.type || "application/octet-stream",
              folder_id: folderId || undefined,
              tags: tags && tags.length > 0 ? tags : undefined,
              conflict_action: conflictAction,
              content_hash: hash || undefined,
            }),
            signal: abortController.signal,
          });

          const { file_id, upload_url, filename: assignedFilename } = session;
          if (assignedFilename && assignedFilename !== file.name) {
            useTransferStore.getState().updateTransfer(txId, { fileName: assignedFilename });
          }
          useTransferStore.getState().updateTransfer(txId, {
            fileId: file_id,
            chunks: [{ index: 0, status: "uploading", retries: 0 }],
          });

          appendLog("Uploading file payload directly to storage provider.");
          const startTime = Date.now();
          await uploadChunkViaXhr(
            upload_url,
            file,
            file.type || "application/octet-stream",
            abortController.signal,
            (loaded) => {
              const durationSec = (Date.now() - startTime) / 1000 || 0.1;
              const speed = loaded / durationSec;
              useTransferStore.getState().updateTransfer(txId, {
                transferredBytes: Math.min(loaded, file.size),
                speedBytesPerSecond: speed,
                etaSeconds: speed > 0 ? Math.ceil((file.size - loaded) / speed) : null,
              });
            }
          );

          const durationSec = (Date.now() - startTime) / 1000 || 1;
          const speed = file.size / durationSec;
          useTransferStore.getState().updateTransfer(txId, {
            speedBytesPerSecond: speed,
            speedHistory: [{ t: 1, bytesPerSecond: speed }],
          });

          const durationMs = Date.now() - startTime;
          const transferSpeedBps = Math.round((file.size / (durationMs / 1000 || 1)));

          appendLog("Finalizing metadata handshake with backend.");
          await apiClient(`/api/v1/files/${file_id}/complete`, {
            method: "POST",
            body: JSON.stringify({
              content_hash: hash || undefined,
              chunk_count: 1,
              upload_duration_ms: durationMs,
              transfer_speed_bps: transferSpeedBps,
            }),
            signal: abortController.signal,
          });

          useTransferStore.getState().updateTransfer(txId, {
            status: "COMPLETED",
            transferredBytes: file.size,
            completedAt: new Date().toISOString(),
            chunks: [{ index: 0, status: "complete", retries: 0 }],
          });
          appendLog("Upload completed and verified successfully.");
          activeUploadsRegistry.delete(txId);
          return file_id;
        } catch (err: any) {
          if (err.name === "AbortError") {
            appendLog("Upload paused.");
          } else {
            useTransferStore.getState().updateTransfer(txId, { status: "failed" });
            appendLog(`Upload failed: ${err.message}`, "error");
            activeUploadsRegistry.delete(txId);
            throw err;
          }
        }
      } else {
        // --- MULTIPART UPLOAD ---
        let fileId = "";
        let uploadId = "";
        const multipartStartTime = Date.now();

        try {
          appendLog(`Initiating multipart upload session (${totalParts} parts).`);
          const session = await apiClient("/api/v1/files/multipart-session", {
            method: "POST",
            body: JSON.stringify({
              filename: file.name,
              file_size: file.size,
              content_type: file.type || "application/octet-stream",
              folder_id: folderId || undefined,
              part_count: totalParts,
              conflict_action: conflictAction,
              content_hash: hash || undefined,
            }),
            signal: abortController.signal,
          });

          const { file_id, upload_id, part_urls, filename: assignedFilename } = session;
          if (assignedFilename && assignedFilename !== file.name) {
            useTransferStore.getState().updateTransfer(txId, { fileName: assignedFilename });
          }
          fileId = file_id;
          uploadId = upload_id;

          useTransferStore.getState().updateTransfer(txId, {
            fileId: file_id,
            uploadId: upload_id,
            partUrls: part_urls,
          });

          appendLog("Handshake complete. Dispatching parallel upload workers.");

          const speedHistory: { t: number; bytesPerSecond: number }[] = [];
          const partLoadedBytes = new Map<number, number>();
          const etags: string[] = [];

          const uploadPromises = part_urls.map(
            async (part: { part_number: number; url: string }) => {
              const idx = part.part_number - 1;
              const start = idx * optimalChunkSize;
              const end = Math.min(start + optimalChunkSize, file.size);
              const chunk = file.slice(start, end);
              const chunkSize = end - start;

              const tx = useTransferStore.getState().transfers.find((t) => t.id === txId);
              if (tx) {
                const currentChunks = [...tx.chunks];
                currentChunks[idx] = { index: idx, status: "uploading", retries: 0 };
                useTransferStore.getState().updateTransfer(txId, { chunks: currentChunks });
              }

              const startTime = Date.now();
              const etag = await uploadChunkViaXhr(
                part.url,
                chunk,
                file.type || "application/octet-stream",
                abortController.signal,
                (loaded) => {
                  partLoadedBytes.set(idx, loaded);
                  let currentTotal = 0;
                  for (const bytes of partLoadedBytes.values()) {
                    currentTotal += bytes;
                  }
                  const durationSec = (Date.now() - startTime) / 1000 || 0.1;
                  const speed = loaded / durationSec;
                  useTransferStore.getState().updateTransfer(txId, {
                    transferredBytes: Math.min(currentTotal, file.size),
                    speedBytesPerSecond: speed,
                  });
                }
              );

              if (!etag) {
                throw new Error(`Did not receive ETag header for part ${part.part_number}`);
              }

              partLoadedBytes.set(idx, chunkSize);
              let currentTransferred = 0;
              for (const bytes of partLoadedBytes.values()) {
                currentTransferred += bytes;
              }

              const durationSec = (Date.now() - startTime) / 1000 || 1;
              const speed = chunkSize / durationSec;

              const txLatest = useTransferStore.getState().transfers.find((t) => t.id === txId);
              if (txLatest) {
                const currentChunks = [...txLatest.chunks];
                currentChunks[idx] = { index: idx, status: "complete", retries: 0 };
                
                etags[idx] = etag;

                const lastT = speedHistory.length > 0 ? speedHistory[speedHistory.length - 1].t : 0;
                speedHistory.push({ t: lastT + 1, bytesPerSecond: speed });

                const avgSpeed = speedHistory.reduce((acc, curr) => acc + curr.bytesPerSecond, 0) / speedHistory.length;
                const remainingBytes = file.size - currentTransferred;
                const eta = avgSpeed > 0 ? Math.ceil(remainingBytes / avgSpeed) : null;

                useTransferStore.getState().updateTransfer(txId, {
                  chunks: currentChunks,
                  etags,
                  transferredBytes: Math.min(currentTransferred, file.size),
                  speedBytesPerSecond: avgSpeed,
                  speedHistory: speedHistory.slice(-30),
                  etaSeconds: eta,
                  logs: [
                    ...txLatest.logs,
                    {
                      id: Math.random().toString(),
                      timestamp: new Date().toISOString(),
                      level: "info",
                      message: `Part #${part.part_number} uploaded successfully.`,
                    },
                  ],
                });
              }

              return {
                part_number: part.part_number,
                etag: etag,
              };
            },
          );

          const completedParts = await Promise.all(uploadPromises);

          const totalDurationMs = Date.now() - multipartStartTime;
          const transferSpeedBps = Math.round((file.size / (totalDurationMs / 1000 || 1)));

          appendLog("Assembling parts and validating signature integrity.");
          useTransferStore.getState().updateTransfer(txId, { status: "ASSEMBLING" });
          await apiClient(`/api/v1/files/${fileId}/complete-multipart`, {
            method: "POST",
            body: JSON.stringify({
              upload_id: uploadId,
              parts: completedParts.sort((a, b) => a.part_number - b.part_number),
              content_hash: hash || undefined,
              chunk_count: completedParts.length,
              upload_duration_ms: totalDurationMs,
              transfer_speed_bps: transferSpeedBps,
            }),
            signal: abortController.signal,
          });

          useTransferStore.getState().updateTransfer(txId, {
            status: "COMPLETED",
            completedAt: new Date().toISOString(),
          });
          appendLog("Multipart upload successfully completed.");
          activeUploadsRegistry.delete(txId);
          return fileId;
        } catch (uploadError: any) {
          if (uploadError.name === "AbortError") {
            appendLog("Upload paused.");
          } else {
            useTransferStore.getState().updateTransfer(txId, { status: "failed" });
            appendLog(`Upload failed: ${uploadError.message}`, "error");
            activeUploadsRegistry.delete(txId);

            if (fileId && uploadId) {
              await apiClient(`/api/v1/files/${fileId}/abort-multipart`, {
                method: "POST",
                body: JSON.stringify({ upload_id: uploadId }),
              }).catch((err) => console.error("Failed to abort multipart session:", err));
            }
            throw uploadError;
          }
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["file-thumbnail-blob"] });
      queryClient.invalidateQueries({ queryKey: ["quota"] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "File upload failed");
    },
  });
}

export function getResolvedMimeType(file: File): string {
  if (file.type && file.type !== "application/octet-stream") {
    return file.type;
  }
  const ext = file.name.split(".").pop()?.toLowerCase();
  switch (ext) {
    // Developer & Code
    case "json":
      return "application/json";
    case "yaml":
    case "yml":
      return "application/x-yaml";
    case "js":
    case "mjs":
    case "cjs":
      return "text/javascript";
    case "ts":
    case "tsx":
      return "text/typescript";
    case "jsx":
      return "text/javascript";
    case "py":
      return "text/x-python";
    case "go":
      return "text/x-go";
    case "rs":
      return "text/x-rust";
    case "java":
      return "text/x-java-source";
    case "c":
      return "text/x-c";
    case "cpp":
    case "cc":
    case "h":
    case "hpp":
      return "text/x-c++";
    case "sql":
      return "text/x-sql";
    case "html":
    case "htm":
      return "text/html";
    case "css":
      return "text/css";
    case "xml":
      return "text/xml";
    case "sh":
    case "bash":
    case "zsh":
      return "text/x-shellscript";
    case "md":
    case "markdown":
      return "text/markdown";
    case "csv":
      return "text/csv";
    case "toml":
      return "text/x-toml";
    case "graphql":
    case "gql":
      return "application/graphql";
    case "wasm":
      return "application/wasm";
    case "proto":
      return "application/x-protobuf";
    case "env":
      return "text/plain";

    // Apple & Media
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "avif":
      return "image/avif";
    case "mov":
      return "video/quicktime";
    case "m4a":
      return "audio/x-m4a";
    case "aiff":
    case "aif":
      return "audio/x-aiff";
    case "pages":
      return "application/x-iwork-pages-sffpages";
    case "numbers":
      return "application/x-iwork-numbers-sffnumbers";
    case "key":
      return "application/x-iwork-keynote-sffkey";
    case "dmg":
      return "application/x-apple-diskimage";
    case "plist":
      return "application/x-plist";

    // Documents & Common
    case "pdf":
      return "application/pdf";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "svg":
      return "image/svg+xml";
    case "parquet":
      return "application/vnd.apache.parquet";
    case "sqlite":
    case "sqlite3":
    case "db":
      return "application/x-sqlite3";
    default:
      return file.type || "application/octet-stream";
  }
}
