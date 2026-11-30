import type { Metadata } from "next";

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
    const res = await fetch(`${apiBase}/api/v1/folders/public/${id}`, {
      next: { revalidate: 60 },
    });

    if (!res.ok) {
      return {
        title: "Shared Folder | PushPostVault",
        description: "Access and download shared folders securely on PushPostVault.",
      };
    }

    const json = await res.json();
    const data = json.data;

    const folderName = data?.folder?.name || "Shared Folder";
    const fileCount = Array.isArray(data?.files) ? `${data.files.length} files` : "Folder";

    const titleWithBrand = `${folderName} (Shared Folder) | PushPostVault`;
    const cleanTitle = `${folderName} (Shared Folder)`;
    const description = `Access and download files from "${folderName}" securely on PushPostVault. Fast, organized, and secure cloud sharing.`;

    const ogImageUrl = `${siteUrl}/og?title=${encodeURIComponent(
      folderName
    )}&size=${encodeURIComponent(fileCount)}&type=FOLDER`;

    return {
      title: titleWithBrand,
      description,
      openGraph: {
        title: cleanTitle,
        description,
        url: `${siteUrl}/s/folder/${id}`,
        siteName: "PushPostVault",
        type: "website",
        images: [
          {
            url: ogImageUrl,
            width: 1200,
            height: 630,
            alt: folderName,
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
      title: "Shared Folder | PushPostVault",
      description: "Access and download shared folders securely on PushPostVault.",
    };
  }
}

export default function PublicFolderLayout({ children }: LayoutProps) {
  return <>{children}</>;
}
