"use client";

import { useRouter } from "next/navigation";
import {
  MoreVertical,
  Download,
  Trash2,
  Share2,
  Pencil,
  Check,
  ExternalLink,
  Move,
  Star,
} from "lucide-react";
import { FileRecord } from "@/types";
import { Card } from "@/components/ui/card";
import { FileKindIcon } from "@/components/shared/file-kind-icon";
import { formatBytes, formatRelativeTime, cn } from "@/lib/utils";
import { downloadFile } from "@/lib/download";
import { RichFilePreview } from "./rich-file-preview";
import { MoveItemModal } from "./move-item-modal";
import {
  useDeleteFileMutation,
  useToggleShareMutation,
  useFileImageBlob,
  useRenameFileMutation,
} from "@/services";
import { useFilesStore } from "@/store/files.store";
import { useState, useRef, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import toast from "react-hot-toast";
import { useConfirm } from "@/components/ui/confirm-dialog";

export function FileCard({
  file,
  onContextMenu,
}: {
  file: FileRecord;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const deleteMutation = useDeleteFileMutation();
  const toggleShareMutation = useToggleShareMutation();
  const renameMutation = useRenameFileMutation();
  const selectedItems = useFilesStore((s) => s.selectedItems);
  const toggleSelectItem = useFilesStore((s) => s.toggleSelectItem);
  const starredIds = useFilesStore((s) => s.starredIds);
  const toggleStar = useFilesStore((s) => s.toggleStar);
  const isStarred = file.starred || starredIds.includes(file.id);

  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [isMoveOpen, setIsMoveOpen] = useState(false);
  const [newFileName, setNewFileName] = useState(file.name);

  const ext = file.name.includes(".")
    ? file.name.split(".").pop()?.toLowerCase() || ""
    : "";

  const isVisualMedia =
    file.kind === "image" ||
    file.kind === "video" ||
    [
      "jpg", "jpeg", "png", "webp", "gif", "svg", "heic", "heif", "avif",
      "mp4", "mov", "webm", "mkv"
    ].includes(ext) ||
    (file.kind === "document" &&
      (file.mimeType === "application/pdf" || ext === "pdf"));

  const { data: previewUrl } = useFileImageBlob(
    file.id,
    isVisualMedia && !file.thumbnailUrl && file.status === "READY"
  );
  const displayUrl = file.thumbnailUrl || (isVisualMedia ? previewUrl : undefined);
  const isSelected = selectedItems.some((item) => item.id === file.id);
  const [imgError, setImgError] = useState(false);

  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
      }
    };
  }, []);

  const handleOpenFile = (e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();

    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }

    router.push(`/files/${file.id}`);
  };

  const handleCardClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
    }

    clickTimerRef.current = setTimeout(() => {
      toggleSelectItem(file.id, "file");
      clickTimerRef.current = null;
    }, 280);
  };

  const handleSelectToggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    toggleSelectItem(file.id, "file");
  };

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    downloadFile(file.id, file.name);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    try {
      await renameMutation.mutateAsync({ id: file.id, filename: newFileName.trim() });
      toast.success("File renamed successfully");
      setIsRenameOpen(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to rename file");
    }
  };

  const handleDelete = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const ok = await confirm({
      title: "Delete File",
      description: `Are you sure you want to delete "${file.name}"?`,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "danger",
    });
    if (ok) {
      deleteMutation.mutate(file.id);
    }
  };

  const handleToggleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const willBePublic = !file.shared;
    toggleShareMutation.mutate(
      { id: file.id, isPublic: willBePublic },
      {
        onSuccess: () => {
          if (willBePublic) {
            const shareUrl = `${window.location.origin}/s/${file.id}`;
            if (navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(shareUrl).then(
                () => toast.success("Link copied to clipboard!"),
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

  return (
    <>
      <Card
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(
            "application/x-bytevault-item",
            JSON.stringify({ id: file.id, name: file.name, type: "file" })
          );
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={handleCardClick}
        onDoubleClick={handleOpenFile}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onContextMenu?.(e);
        }}
        className={cn(
          "group relative flex flex-col rounded-2xl border bg-bg-surface p-2.5 transition-all duration-200 cursor-pointer select-none active:opacity-70",
          isSelected
            ? "ring-2 ring-accent border-accent bg-accent/[0.04] shadow-lg shadow-accent/10"
            : "border-border/80 hover:border-border-strong hover:shadow-md hover:bg-bg-overlay/20"
        )}
      >
        {/* Top Header: Selectable Icon + Title + Action Menu */}
        <div className="flex items-center gap-2 mb-2 px-1">
          {/* Select Toggle Button / Kind Icon */}
          <button
            type="button"
            onClick={handleSelectToggle}
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-sm transition-all cursor-pointer",
              isSelected
                ? "bg-accent text-bg"
                : "hover:ring-2 hover:ring-accent/50 group-hover:scale-105"
            )}
            style={
              isSelected
                ? undefined
                : {
                    backgroundColor: `${file.thumbnailColor}18`,
                    color: file.thumbnailColor,
                  }
            }
            title={isSelected ? "Deselect file" : "Select file"}
          >
            {isSelected ? (
              <Check className="h-4 w-4 stroke-[2.5]" />
            ) : (
              <FileKindIcon kind={file.kind} className="h-4 w-4" />
            )}
          </button>

          {/* File Name */}
          <div className="flex-1 min-w-0">
            <p
              className={cn(
                "truncate text-[13px] font-semibold transition-colors",
                isSelected ? "text-accent-bright" : "text-ink group-hover:text-accent"
              )}
              title={file.name}
            >
              {file.name}
            </p>
          </div>

          {/* Star Button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleStar(file.id);
            }}
            className="p-1 rounded text-ink-muted hover:text-amber-400 transition-colors"
            title={isStarred ? "Unstar file" : "Star file"}
          >
            <Star
              className={cn(
                "h-3.5 w-3.5",
                isStarred
                  ? "fill-amber-400 text-amber-400"
                  : "text-ink-muted opacity-0 group-hover:opacity-100"
              )}
            />
          </button>

          {/* Actions Dropdown Menu */}
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint hover:bg-bg-raised hover:text-ink transition-colors"
                  aria-label="File options"
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44 bg-bg-surface border-border-strong text-ink">
                <DropdownMenuItem
                  onClick={handleOpenFile}
                  className="gap-2 text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Details
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    setNewFileName(file.name);
                    setIsRenameOpen(true);
                  }}
                  className="gap-2 text-xs"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setIsMoveOpen(true)}
                  className="gap-2 text-xs"
                >
                  <Move className="h-3.5 w-3.5" />
                  Move to Folder
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handleDownload} className="gap-2 text-xs">
                  <Download className="h-3.5 w-3.5" />
                  Download
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handleToggleShare} className="gap-2 text-xs">
                  <Share2 className="h-3.5 w-3.5" />
                  {file.shared ? "Make Private" : "Share Link"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={handleDelete}
                  className="gap-2 text-xs text-danger focus:text-danger focus:bg-danger/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Middle Canvas: Large Visual Preview Canvas */}
        <div
          className={cn(
            "relative h-36 sm:h-40 w-full rounded-xl overflow-hidden border flex items-center justify-center transition-all",
            isSelected
              ? "bg-accent/10 border-accent/30"
              : "bg-bg-raised/70 border-border/50 group-hover:bg-bg-raised"
          )}
        >
          {displayUrl && !imgError ? (
            <img
              src={displayUrl}
              alt={file.name}
              className="h-full w-full object-cover object-center group-hover:scale-105 transition-transform duration-300 ease-out"
              loading="lazy"
              onError={() => setImgError(true)}
            />
          ) : (
            <RichFilePreview file={file} />
          )}
        </div>

        {/* Bottom Footer: Size/Date & Tag Badges */}
        <div className="flex items-center justify-between gap-2 mt-2 px-1 text-[11px] text-ink-muted">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-mono text-ink-faint">{formatBytes(file.sizeBytes)}</span>
            <span className="text-ink-faint">•</span>
            <span className="truncate">{formatRelativeTime(file.uploadedAt)}</span>
          </div>

          {/* Tags Chips */}
          {file.tags && file.tags.length > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              {file.tags.slice(0, 1).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-accent/10 text-accent border border-accent/20 truncate max-w-[85px]"
                  title={tag}
                >
                  #{tag}
                </span>
              ))}
              {file.tags.length > 1 && (
                <span
                  className="text-[9px] font-semibold text-ink-faint px-1 py-0.5 rounded bg-bg-raised"
                  title={file.tags.slice(1).join(", ")}
                >
                  +{file.tags.length - 1}
                </span>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* Rename Modal */}
      {isRenameOpen && (
        <Dialog open onOpenChange={setIsRenameOpen}>
          <DialogContent className="sm:max-w-md bg-bg-surface border-border-strong text-ink">
            <DialogHeader>
              <DialogTitle>Rename File</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleRenameSubmit} className="flex flex-col gap-4 py-2">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-ink-muted">File Name</label>
                <Input
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setIsRenameOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={renameMutation.isPending}>
                  {renameMutation.isPending ? "Renaming..." : "Save"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {isMoveOpen && (
        <MoveItemModal
          itemId={file.id}
          itemType="file"
          currentParentId={file.folderId}
          onClose={() => setIsMoveOpen(false)}
        />
      )}
    </>
  );
}
