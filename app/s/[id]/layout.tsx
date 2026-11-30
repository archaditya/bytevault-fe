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
    const res = await fetch(`${apiBase}/api/v1/files/public/${id}/metadata`, {
      next: { revalidate: 60 },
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

    const titleWithBrand = formattedSize
      ? `${filename} (${formattedSize}) | PushPostVault`
      : `${filename} | PushPostVault`;

    const cleanTitle = formattedSize
      ? `${filename} (${formattedSize})`
      : filename;

    const description = `Download ${filename}${
      formattedSize ? ` (${formattedSize})` : ""
    } securely on PushPostVault. Resumable, high-speed transfer with auto-expiring links.`;

    const ogImageUrl = `${siteUrl}/og?title=${encodeURIComponent(
      filename
    )}&size=${encodeURIComponent(formattedSize)}&type=${encodeURIComponent(
      badge
    )}`;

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
      title: "Shared File | PushPostVault",
      description: "Download shared files securely on PushPostVault.",
    };
  }
}

export default function PublicFileLayout({ children }: LayoutProps) {
  return <>{children}</>;
}
