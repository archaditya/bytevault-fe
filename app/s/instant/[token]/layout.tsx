import type { Metadata } from "next";
import { formatBytes, getFriendlyFileType } from "@/lib/utils";

interface LayoutProps {
  children: React.ReactNode;
  params: Promise<{ token: string }>;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.pushpostvault.com";
  const apiBase =
    process.env.INTERNAL_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://localhost:8080";

  try {
    const res = await fetch(
      `${apiBase}/api/v1/ephemeral/metadata/${encodeURIComponent(token)}`,
      {
        next: { revalidate: 30 },
        signal: AbortSignal.timeout(2000),
      }
    );

    if (!res.ok) {
      return {
        title: "Instant File Share | PushPostVault",
        description: "Direct, self-expiring file transfer on PushPostVault.",
      };
    }

    const json = await res.json();
    const share = json?.data?.share;

    if (!share || !share.filename) {
      return {
        title: "Instant File Share | PushPostVault",
        description: "Direct, self-expiring file transfer on PushPostVault.",
      };
    }

    const filename = share.filename;
    const formattedSize = share.file_size ? formatBytes(share.file_size) : "";
    const typeInfo = getFriendlyFileType(share.content_type, filename);
    const badge = typeInfo.badge || "FILE";

    const uploadPending = share.status === "UPLOADING";
    const cleanTitle = uploadPending ? `${filename} — Upload pending` : filename;
    const titleWithBrand = `${cleanTitle} | PushPostVault`;
    const customDesc =
      typeof share.description === "string" ? share.description.trim() : "";
    const description = uploadPending
      ? "Upload incomplete. The sender has not finished uploading this file. Preview and download will be available after the upload completes."
      : customDesc
      ? `${customDesc}${formattedSize ? ` (${formattedSize})` : ""}`
      : `${typeInfo.label}${
          formattedSize ? ` • ${formattedSize}` : ""
        } • Instant Share on PushPostVault`;

    const ogImageUrl =
      !uploadPending && share.thumbnail_url && typeof share.thumbnail_url === "string"
        ? share.thumbnail_url.startsWith("http")
          ? share.thumbnail_url
          : `${siteUrl}${share.thumbnail_url.startsWith("/") ? "" : "/"}${share.thumbnail_url}`
        : `${siteUrl}/og?size=${encodeURIComponent(
            formattedSize
          )}&type=${encodeURIComponent(badge)}${uploadPending ? "&status=uploading" : ""}`;

    return {
      title: titleWithBrand,
      description,
      openGraph: {
        title: cleanTitle,
        description,
        url: `${siteUrl}/s/instant/${encodeURIComponent(token)}`,
        siteName: "PushPostVault",
        type: "website",
        images: [
          {
            url: ogImageUrl,
            width: 1200,
            height: 630,
            alt: filename,
          },
        ],
      },
      twitter: {
        card: "summary_large_image",
        title: cleanTitle,
        description,
        images: [ogImageUrl],
      },
    };
  } catch {
    return {
      title: "Instant File Share | PushPostVault",
      description: "Direct, self-expiring file transfer on PushPostVault.",
    };
  }
}

export default function InstantShareLayout({ children }: LayoutProps) {
  return <>{children}</>;
}
