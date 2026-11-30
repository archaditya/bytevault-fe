import type { Metadata } from "next";
import { formatBytes, getFriendlyFileType } from "@/lib/utils";

interface LayoutProps {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.pushpostvault.com";
  const apiBase =
    process.env.INTERNAL_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://localhost:8080";

  try {
    const res = await fetch(`${apiBase}/api/v1/files/public/${id}/metadata?lite=true`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(2000),
    });

    if (!res.ok) {
      return {
        title: "Shared File | PushPostVault",
        description: "Download shared files securely on PushPostVault.",
      };
    }

    const json = await res.json();
    const data = json.data;

    if (!data || !data.filename) {
      return {
        title: "Shared File | PushPostVault",
        description: "Download shared files securely on PushPostVault.",
      };
    }

    const filename = data.filename;
    const formattedSize = data.file_size ? formatBytes(data.file_size) : "";
    const typeInfo = getFriendlyFileType(data.content_type, filename);
    const badge = typeInfo.badge || "FILE";

    const titleWithBrand = `${filename} | PushPostVault`;
    const cleanTitle = filename;
    const customDesc =
      typeof data.description === "string" ? data.description.trim() : "";
    const description = customDesc
      ? `${customDesc}${formattedSize ? ` (${formattedSize})` : ""}`
      : `${typeInfo.label}${
          formattedSize ? ` • ${formattedSize}` : ""
        } • Shared via PushPostVault`;

    let ogImageUrl: string;
    let isGeneratedCard = false;

    if (data.thumbnail_url && typeof data.thumbnail_url === "string") {
      ogImageUrl = data.thumbnail_url.startsWith("http")
        ? data.thumbnail_url
        : `${siteUrl}${data.thumbnail_url.startsWith("/") ? "" : "/"}${data.thumbnail_url}`;
    } else if (data.has_thumbnail) {
      ogImageUrl = `${siteUrl}/api/v1/files/public/${id}/thumbnail`;
    } else if (
      data.content_type &&
      typeof data.content_type === "string" &&
      data.content_type.toLowerCase().startsWith("image/") &&
      (!data.file_size || data.file_size <= 5 * 1024 * 1024)
    ) {
      ogImageUrl = `${siteUrl}/api/v1/files/public/${id}?inline=true`;
    } else {
      isGeneratedCard = true;
      ogImageUrl = `${siteUrl}/og?size=${encodeURIComponent(
        formattedSize
      )}&type=${encodeURIComponent(badge)}`;
    }

    return {
      title: titleWithBrand,
      description,
      openGraph: {
        title: cleanTitle,
        description,
        url: `${siteUrl}/s/${id}`,
        siteName: "PushPostVault",
        type: "website",
        images: [
          isGeneratedCard
            ? {
                url: ogImageUrl,
                width: 1200,
                height: 630,
                alt: filename,
              }
            : {
                url: ogImageUrl,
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
      title: "Shared File | PushPostVault",
      description: "Download shared files securely on PushPostVault.",
    };
  }
}

export default function PublicFileLayout({ children }: LayoutProps) {
  return <>{children}</>;
}
