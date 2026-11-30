"use client";

import { use, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getAccessToken, fetchWithAuth } from "@/lib/api-client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Download,
  Share2,
  Star,
  ChevronLeft,
  ChevronRight,
  Home,
  Folder,
  Hash,
  Calendar,
  Trash2,
  Globe,
  Eye,
  ExternalLink,
  Maximize2,
  Minimize2,
  Move,
  Copy,
  Lock,
  HardDrive,
  Info,
} from "lucide-react";
import {
  useFile,
  useFileHistory,
  useDeleteFileMutation,
  useToggleShareMutation,
  useUpdateFileDescriptionMutation,
  useFoldersFlat,
} from "@/services";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FileKindIcon } from "@/components/shared/file-kind-icon";
import { RichFilePreview } from "@/features/files/components/rich-file-preview";
import { ExcelPreview } from "@/features/files/components/preview/excel-preview";
import { DocxPreview } from "@/features/files/components/preview/docx-preview";
import { CodePreview } from "@/features/files/components/preview/code-preview";
import { MoveItemModal } from "@/features/files/components/move-item-modal";
import {
  cn,
  formatBytes,
  formatRelativeTime,
  formatDate,
  formatDateTime,
  truncateMiddle,
  getFriendlyFileType,
} from "@/lib/utils";
import toast from "react-hot-toast";
import { useConfirm } from "@/components/ui/confirm-dialog";

const actionLabel: Record<string, string> = {
  uploaded: "Uploaded",
  downloaded: "Downloaded",
  shared: "Shared",
  moved: "Moved",
  replicated: "Replicated",
};

export default function FileDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const id = resolvedParams.id;

  const router = useRouter();
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  // Load token for iframe preview
  const [token, setToken] = useState("");
  useEffect(() => {
    setToken(getAccessToken() || "");
  }, []);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMoveOpen, setIsMoveOpen] = useState(false);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loadingText, setLoadingText] = useState(false);

  const { data: file, isLoading } = useFile(id);
  const { data: history = [] } = useFileHistory(id);
  const { data: allFolders } = useFoldersFlat();

  const folderTrail = useMemo(() => {
    if (!file?.folderId || !allFolders) return [];
    const trail: { id: string; name: string }[] = [];
    let curr: any = allFolders.find((f) => f.id === file.folderId);
    while (curr) {
      trail.unshift({ id: curr.id, name: curr.name });
      curr = curr.parent_id ? allFolders.find((f) => f.id === curr.parent_id) : null;
    }
    return trail;
  }, [file?.folderId, allFolders]);

  const parentFolder = useMemo(() => {
    if (!file?.folderId || !allFolders) return null;
    return allFolders.find((f) => f.id === file.folderId) || null;
  }, [file?.folderId, allFolders]);

  const deleteMutation = useDeleteFileMutation();
  const toggleShareMutation = useToggleShareMutation();
  const updateDescriptionMutation = useUpdateFileDescriptionMutation();

  const [descriptionInput, setDescriptionInput] = useState("");
  useEffect(() => {
    setDescriptionInput(file?.description || "");
  }, [file?.description]);

  const handleSaveDescription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    try {
      await updateDescriptionMutation.mutateAsync({
        id: file.id,
        description: descriptionInput.trim(),
      });
      toast.success("Description saved");
    } catch (err: any) {
      toast.error(err.message || "Failed to save description");
    }
  };
  const [isTruncated, setIsTruncated] = useState(false);

  const ext = useMemo(() => {
    return file?.name?.includes(".") ? file.name.split(".").pop()?.toLowerCase() || "" : "";
  }, [file]);

  const friendlyType = useMemo(() => {
    if (!file) return { label: "Unknown File", badge: "FILE", category: "other" as const };
    return getFriendlyFileType(file.mimeType, file.name);
  }, [file]);

  const isExcel = useMemo(() => {
    if (!file) return false;
    const ct = (file.mimeType || "").toLowerCase();
    return ["xlsx", "xls", "csv", "tsv"].includes(ext) || ct.includes("spreadsheet") || ct.includes("excel") || ct.includes("csv");
  }, [file, ext]);

  const isWord = useMemo(() => {
    if (!file) return false;
    const ct = (file.mimeType || "").toLowerCase();
    return ["docx", "doc"].includes(ext) || ct.includes("wordprocessingml") || ct.includes("msword");
  }, [file, ext]);

  const isTextType = useMemo(() => {
    if (!file || isExcel || isWord) return false;
    const ct = (file.mimeType || "").toLowerCase();
    const fn = (file.name || "").toLowerCase();
    return (
      ct.startsWith("text/") ||
      ct.includes("json") ||
      ct.includes("javascript") ||
      ct.includes("typescript") ||
      fn.endsWith(".txt") ||
      fn.endsWith(".md") ||
      fn.endsWith(".json") ||
      fn.endsWith(".js") ||
      fn.endsWith(".ts") ||
      fn.endsWith(".tsx") ||
      fn.endsWith(".jsx") ||
      fn.endsWith(".css") ||
      fn.endsWith(".html") ||
      fn.endsWith(".yaml") ||
      fn.endsWith(".yml") ||
      fn.endsWith(".go") ||
      fn.endsWith(".py") ||
      fn.endsWith(".sql") ||
      fn.endsWith(".sh") ||
      fn.endsWith(".env") ||
      fn.endsWith(".log")
    );
  }, [file, isExcel, isWord]);

  useEffect(() => {
    if (isTextType && !isExcel && !isWord && file?.id && previewUrl) {
      setLoadingText(true);
      fetchWithAuth(previewUrl)
        .then((res) => {
          if (!res.ok) throw new Error("Failed to load text preview");
          return res.text();
        })
        .then((text) => {
          if (text.length > 100 * 1024) {
            setTextContent(text.substring(0, 100 * 1024));
            setIsTruncated(true);
          } else {
            setTextContent(text);
            setIsTruncated(false);
          }
        })
        .catch(() => {
          setTextContent("Preview not available. Please download the file to view its contents.");
        })
        .finally(() => {
          setLoadingText(false);
        });
    }
  }, [isTextType, isExcel, isWord, token, file?.id]);

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center bg-bg">
        <div className="flex flex-col items-center gap-2">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          <span className="font-mono text-[12px] text-ink-muted">
            Loading file metadata...
          </span>
        </div>
      </div>
    );
  }

  if (!file) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <h2 className="text-lg font-semibold text-ink">File not found</h2>
        <p className="mt-1 text-[13px] text-ink-muted">
          The file you are looking for does not exist or has been deleted.
        </p>
        <Link
          href="/files"
          className="mt-4 inline-flex items-center gap-1 text-[13px] text-accent hover:underline"
        >
          Back to files
        </Link>
      </div>
    );
  }

  const handleDownload = () => {
    window.open(`/api/v1/files/${file.id}/download?token=${token}`, "_blank");
    setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: ["files", file.id] });
      queryClient.invalidateQueries({ queryKey: ["files"] });
    }, 1200);
  };

  const handleToggleShare = () => {
    const willBePublic = !file.shared;
    toggleShareMutation.mutate(
      { id: file.id, isPublic: willBePublic },
      {
        onSuccess: () => {
          if (willBePublic) {
            const shareUrl = `${window.location.origin}/s/${file.id}`;
            if (navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(shareUrl).then(
                () => toast.success("File is public & link copied to clipboard!"),
                () => toast.success("File is now public")
              );
            } else {
              toast.success("File is now public");
            }
          } else {
            toast.success("File is now private");
          }
        },
      }
    );
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(`${window.location.origin}/s/${file.id}`);
    toast.success("Link copied to clipboard!");
  };

  const handleDelete = async () => {
    const ok = await confirm({
      title: "Delete File",
      description: `Are you sure you want to delete "${file.name}"?`,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "danger",
    });
    if (ok) {
      deleteMutation.mutate(file.id, {
        onSuccess: () => {
          toast.success("File deleted");
          router.push("/files");
        },
      });
    }
  };

  const previewUrl = `/api/v1/files/${file.id}/download?token=${token}&inline=true`;

  return (
    <div className="flex flex-col gap-5">
      {/* Top Breadcrumb Navigation */}
      <div className="flex items-center gap-1.5 text-xs text-ink-muted overflow-x-auto no-scrollbar py-0.5">
        <Link
          href="/files"
          className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-ink-muted hover:text-ink hover:bg-bg-raised font-medium transition-colors shrink-0"
        >
          <Home className="h-3.5 w-3.5" />
          <span>Home</span>
        </Link>
        {folderTrail.map((f) => (
          <div key={f.id} className="flex items-center gap-1.5 shrink-0">
            <ChevronRight className="h-3.5 w-3.5 text-ink-faint shrink-0" />
            <Link
              href={`/files?folder=${f.id}`}
              className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-accent-bright bg-accent/10 border border-accent/20 hover:bg-accent/20 font-medium transition-colors shrink-0"
            >
              <Folder className="h-3.5 w-3.5 text-accent" />
              <span>{f.name}</span>
            </Link>
          </div>
        ))}
        <ChevronRight className="h-3.5 w-3.5 text-ink-faint shrink-0" />
        <span className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-accent/15 text-accent-bright font-semibold border border-accent/30 truncate max-w-[200px] sm:max-w-[300px]">
          {file.name}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md"
            style={{
              backgroundColor: `${file.thumbnailColor}1A`,
              color: file.thumbnailColor,
            }}
          >
            <FileKindIcon kind={file.kind} className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-ink truncate">
                {truncateMiddle(file.name, 50)}
              </h2>
              {file.starred && <Star className="h-4 w-4 fill-live text-live shrink-0" />}
            </div>
            <p className="mt-0.5 text-[13px] text-ink-muted truncate">{file.path}</p>
          </div>
        </div>

        {/* Action buttons — responsive grid on mobile */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-2 sm:shrink-0">
          {file.shared && (
            <Button size="sm" variant="secondary" onClick={handleCopyLink}>
              <Share2 className="h-3.5 w-3.5" /> Copy Link
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={handleToggleShare}
            disabled={toggleShareMutation.isPending}
          >
            <Globe className="h-3.5 w-3.5" />{" "}
            {file.shared ? "Make Private" : "Share"}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setIsMoveOpen(true)}
          >
            <Move className="h-3.5 w-3.5" /> Move
          </Button>
          <Button size="sm" onClick={handleDownload}>
            <Download className="h-3.5 w-3.5" /> Download
          </Button>
          <Button
            size="sm"
            variant="danger"
            onClick={handleDelete}
            disabled={deleteMutation.isPending}
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* PREVIEW CARD */}
        <Card className={cn(
          "lg:col-span-2 bg-bg-surface border-border-strong overflow-hidden flex flex-col transition-all",
          isFullscreen && "fixed inset-0 z-50 rounded-none border-none bg-bg-surface"
        )}>
          <div className="bg-bg-raised border-b border-border p-2 px-4 flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-muted flex items-center gap-1.5">
              <Eye className="h-3.5 w-3.5" /> File Preview
            </span>
            <div className="flex items-center gap-2">
              <Badge variant="muted" className="font-mono">
                {file.downloads} Downloads
              </Badge>
              {token && (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1 rounded text-ink-muted hover:text-ink hover:bg-bg-overlay transition-colors inline-flex items-center"
                  title="Open in new tab"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setIsFullscreen(!isFullscreen)}
                className="p-1 rounded text-ink-muted hover:text-ink hover:bg-bg-overlay transition-colors inline-flex items-center"
                title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              >
                {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
          <div className={cn(
            "flex-1 w-full bg-bg-surface relative overflow-hidden",
            isFullscreen
              ? "h-[calc(100vh-48px)] min-h-0"
              : "min-h-[380px] sm:min-h-[520px] lg:min-h-[750px] lg:h-[calc(100vh-220px)]"
          )}>
            {token ? (
              isExcel ? (
                <div className="absolute inset-0 p-3">
                  <ExcelPreview
                    url={previewUrl}
                    filename={file.name}
                    fileSize={file.sizeBytes}
                  />
                </div>
              ) : isWord ? (
                <div className="absolute inset-0 p-3">
                  <DocxPreview
                    url={previewUrl}
                    filename={file.name}
                    fileSize={file.sizeBytes}
                  />
                </div>
              ) : file.mimeType.startsWith("image/") ? (
                <img
                  src={previewUrl}
                  alt="Preview"
                  className="w-full h-full absolute inset-0 object-contain p-4"
                />
              ) : file.mimeType.startsWith("video/") ? (
                <video
                  src={previewUrl}
                  controls
                  className="w-full h-full absolute inset-0 object-contain bg-black"
                />
              ) : file.mimeType === "application/pdf" ? (
                <iframe
                  src={previewUrl}
                  className="w-full h-full absolute inset-0 border-0"
                  title="Preview"
                />
              ) : file.mimeType.startsWith("audio/") ? (
                <div className="absolute inset-0 flex items-center justify-center p-6 bg-bg-surface">
                  <audio src={previewUrl} controls className="w-full max-w-md" />
                </div>
              ) : isTextType ? (
                loadingText ? (
                  <div className="absolute inset-0 flex items-center justify-center p-6 text-sm text-ink-muted">
                    Loading preview...
                  </div>
                ) : (
                  <div className="absolute inset-0 p-3">
                    <CodePreview
                      content={textContent || ""}
                      language={ext || "text"}
                      filename={file.name}
                      isTruncated={isTruncated}
                    />
                  </div>
                )
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 bg-bg-surface overflow-hidden">
                  <div className="w-full max-w-sm h-64 rounded-2xl overflow-hidden border border-border shadow-xl">
                    <RichFilePreview file={file} />
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <Button size="sm" variant="primary" onClick={handleDownload}>
                      <Download className="h-3.5 w-3.5" /> Download ({formatBytes(file.sizeBytes)})
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setIsMoveOpen(true)}>
                      <Move className="h-3.5 w-3.5" /> Move
                    </Button>
                  </div>
                </div>
              )
            ) : (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-sm text-ink-muted animate-pulse">
                  Loading preview...
                </span>
              </div>
            )}
          </div>
        </Card>

        {/* METADATA & SHARING CARD */}
        <div className="flex flex-col gap-4 min-w-0">
          <Card className="bg-bg-surface border-border-strong overflow-hidden shadow-sm">
            <CardHeader className="py-3.5 px-4 bg-bg-raised/40 border-b border-border/70 flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-accent" /> File Information
              </CardTitle>
              <Badge variant="muted" className="text-[10px] uppercase font-mono tracking-wider font-bold">
                {file.kind}
              </Badge>
            </CardHeader>
            <CardContent className="p-4 flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-4">
                <Field
                  label="Size"
                  value={
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-ink text-sm leading-none font-mono">
                        {formatBytes(file.sizeBytes)}
                      </span>
                      <span className="text-[10px] text-ink-faint font-mono mt-1 truncate">
                        {file.sizeBytes.toLocaleString()} bytes
                      </span>
                    </div>
                  }
                  icon={HardDrive}
                />
                <Field
                  label="Format"
                  value={
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="font-semibold text-ink text-[13px] truncate"
                          title={friendlyType.label}
                        >
                          {friendlyType.label}
                        </span>
                      </div>
                      <div className="mt-1">
                        <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-accent/15 text-accent-bright border border-accent/30 font-mono">
                          {friendlyType.badge}
                        </span>
                      </div>
                    </div>
                  }
                  icon={Hash}
                />
                <Field
                  label="Uploaded"
                  value={
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-ink text-sm leading-none">
                        {formatRelativeTime(file.uploadedAt)}
                      </span>
                      <span className="text-[10px] text-ink-faint font-mono mt-1 truncate" title={formatDateTime(file.uploadedAt)}>
                        {formatDate(file.uploadedAt)}
                      </span>
                    </div>
                  }
                  icon={Calendar}
                />
                <Field
                  label="Downloads"
                  value={
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-ink text-sm leading-none font-mono">
                        {file.downloads.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-ink-faint mt-1">
                        Total retrievals
                      </span>
                    </div>
                  }
                  icon={Download}
                />
              </div>

              {/* Location Path bar */}
              <div className="pt-3 border-t border-border/60">
                <div className="flex items-center justify-between text-[11px] text-ink-faint uppercase tracking-wider mb-1">
                  <span className="flex items-center gap-1">
                    <Folder className="h-3 w-3" /> Storage Location
                  </span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(file.path);
                      toast.success("Path copied to clipboard");
                    }}
                    className="hover:text-ink transition-colors flex items-center gap-1 text-[10px] capitalize font-sans cursor-pointer"
                  >
                    <Copy className="h-2.5 w-2.5" /> Copy path
                  </button>
                </div>
                <div className="p-2 rounded-lg bg-bg-raised border border-border/60 font-mono text-[11px] text-ink-muted truncate select-all" title={file.path}>
                  {file.path}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* SHARE SETTINGS CARD */}
          <Card className="bg-bg-surface border-border-strong overflow-hidden shadow-sm">
            <CardHeader className="py-3.5 px-4 bg-bg-raised/40 border-b border-border/70 flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-accent" /> Share Settings
              </CardTitle>
              <Badge variant={file.shared ? "info" : "muted"}>
                {file.shared ? "Public Link Active" : "Private Vault"}
              </Badge>
            </CardHeader>
            <CardContent className="p-4 flex flex-col gap-3">
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-bg-raised border border-border/60">
                <div className={cn(
                  "p-2 rounded-md shrink-0",
                  file.shared ? "bg-accent/15 text-accent-bright" : "bg-bg-overlay text-ink-muted"
                )}>
                  {file.shared ? <Globe className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-ink">
                    {file.shared ? "Public Access Enabled" : "Private & Restricted"}
                  </p>
                  <p className="text-[11px] text-ink-muted mt-0.5 leading-relaxed">
                    {file.shared
                      ? "Anyone on the web with this unique link can view and download this file."
                      : "Only authenticated members with access to this vault can view and access this file."}
                  </p>
                </div>
              </div>

              {file.shared && (
                <div className="flex flex-col gap-1.5 animate-in fade-in duration-150">
                  <span className="text-[11px] uppercase tracking-wider font-medium text-ink-faint">
                    Public Share Link
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={`${typeof window !== "undefined" ? window.location.origin : ""}/s/${file.id}`}
                      className="flex-1 rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs font-mono text-ink outline-none min-w-0 select-all"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={handleCopyLink}
                      className="shrink-0 text-xs"
                    >
                      <Copy className="h-3 w-3 mr-1" /> Copy
                    </Button>
                    <a
                      href={`/s/${file.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded-md border border-border bg-bg-raised text-ink-muted hover:text-ink hover:bg-bg-overlay transition-colors inline-flex items-center"
                      title="Open public share page"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              )}

              <form onSubmit={handleSaveDescription} className="flex flex-col gap-1.5 pt-1 border-t border-border/60">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] uppercase tracking-wider font-medium text-ink-faint">
                    Link Preview Description
                  </span>
                  <span className="text-[10px] text-ink-faint">
                    {descriptionInput.length}/300
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={300}
                    value={descriptionInput}
                    onChange={(e) => setDescriptionInput(e.target.value)}
                    placeholder="Add a short note for link previews..."
                    className="flex-1 rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint outline-none focus:border-accent min-w-0"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    disabled={
                      updateDescriptionMutation.isPending ||
                      descriptionInput.trim() === (file.description || "").trim()
                    }
                    className="shrink-0 text-xs"
                  >
                    {updateDescriptionMutation.isPending ? "Saving..." : "Save"}
                  </Button>
                </div>
              </form>

              <Button
                size="sm"
                variant={file.shared ? "danger" : "primary"}
                className="mt-1 w-full text-xs font-semibold cursor-pointer"
                onClick={handleToggleShare}
                disabled={toggleShareMutation.isPending}
              >
                {toggleShareMutation.isPending ? (
                  "Updating Access..."
                ) : file.shared ? (
                  <>
                    <Lock className="h-3.5 w-3.5 mr-1" /> Revoke Public Access
                  </>
                ) : (
                  <>
                    <Globe className="h-3.5 w-3.5 mr-1" /> Create Public Share Link
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {history.length > 0 && (
        <Card className="bg-bg-surface border-border-strong">
          <CardHeader>
            <CardTitle>Transfer history</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col">
            {history.map((entry: any) => (
              <div
                key={entry.id}
                className="flex items-start justify-between gap-4 border-t border-border py-3 first:border-t-0 first:pt-0"
              >
                <div className="flex items-start gap-3">
                  <Badge variant="muted" className="mt-0.5">
                    {actionLabel[entry.action]}
                  </Badge>
                  <div>
                    <p className="text-[13px] text-ink">{entry.detail}</p>
                    <p className="mt-0.5 text-[12px] text-ink-faint">
                      by {entry.actor}
                    </p>
                  </div>
                </div>
                <span className="whitespace-nowrap font-mono text-[12px] text-ink-faint">
                  {formatRelativeTime(entry.timestamp)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {isMoveOpen && (
        <MoveItemModal
          itemId={file.id}
          itemType="file"
          currentParentId={file.folderId}
          onClose={() => {
            setIsMoveOpen(false);
            queryClient.invalidateQueries({ queryKey: ["files"] });
          }}
        />
      )}
    </div>
  );
}

function Field({
  label,
  value,
  icon: Icon,
  className,
}: {
  label: string;
  value: React.ReactNode;
  icon: any;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 flex flex-col justify-start", className)}>
      <p className="flex items-center gap-1 text-[11px] uppercase tracking-wider font-medium text-ink-faint">
        <Icon className="h-3 w-3 shrink-0 opacity-70" /> <span className="truncate">{label}</span>
      </p>
      <div className="mt-1 text-[13px] font-medium text-ink min-w-0 overflow-hidden">{value}</div>
    </div>
  );
}
