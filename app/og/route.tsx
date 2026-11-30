import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const title = searchParams.get("title") || "Shared File";
    const size = searchParams.get("size") || "";
    const type = (searchParams.get("type") || "FILE").toUpperCase().slice(0, 8);

    // Truncate long titles for neat card presentation
    const displayTitle =
      title.length > 42 ? `${title.slice(0, 24)}...${title.slice(-14)}` : title;

    return new ImageResponse(
      (
        <div
          style={{
            height: "100%",
            width: "100%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            backgroundColor: "#09090b",
            padding: "54px 64px",
            fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
            position: "relative",
            overflow: "hidden",
          }}
        >
          {/* Subtle gradient background glow */}
          <div
            style={{
              position: "absolute",
              top: "-150px",
              right: "-150px",
              width: "500px",
              height: "500px",
              borderRadius: "50%",
              background: "radial-gradient(circle, rgba(249, 115, 22, 0.18) 0%, rgba(9, 9, 11, 0) 70%)",
            }}
          />

          {/* Top Header Bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
              zIndex: 1,
            }}
          >
            {/* Logo + Brand Name */}
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              <div
                style={{
                  width: "44px",
                  height: "44px",
                  borderRadius: "12px",
                  backgroundColor: "#f97316",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {/* Vault Cloud / Lock Icon */}
                <svg
                  width="26"
                  height="26"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
                </svg>
              </div>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <span
                  style={{
                    fontSize: "24px",
                    fontWeight: 800,
                    color: "#ffffff",
                    letterSpacing: "-0.5px",
                  }}
                >
                  PushPost<span style={{ color: "#f97316" }}>Vault</span>
                </span>
              </div>
            </div>

            {/* Secure Share Tag */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "8px 16px",
                borderRadius: "9999px",
                backgroundColor: "rgba(249, 115, 22, 0.12)",
                border: "1px solid rgba(249, 115, 22, 0.35)",
              }}
            >
              <div
                style={{
                  width: "8px",
                  height: "8px",
                  borderRadius: "50%",
                  backgroundColor: "#22c55e",
                }}
              />
              <span
                style={{
                  fontSize: "14px",
                  fontWeight: 600,
                  color: "#fdba74",
                  letterSpacing: "0.5px",
                  textTransform: "uppercase",
                }}
              >
                Verified Share Link
              </span>
            </div>
          </div>

          {/* Central Card Body */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              backgroundColor: "#141417",
              borderRadius: "24px",
              border: "1px solid #27272a",
              padding: "40px",
              gap: "20px",
              zIndex: 1,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              {/* Type Pill */}
              <div
                style={{
                  padding: "6px 16px",
                  borderRadius: "8px",
                  backgroundColor: "#f97316",
                  color: "#09090b",
                  fontSize: "15px",
                  fontWeight: 800,
                  letterSpacing: "0.5px",
                }}
              >
                {type}
              </div>

              {size ? (
                <div
                  style={{
                    padding: "6px 14px",
                    borderRadius: "8px",
                    backgroundColor: "#27272a",
                    color: "#e4e4e7",
                    fontSize: "15px",
                    fontWeight: 600,
                  }}
                >
                  {size}
                </div>
              ) : null}
            </div>

            {/* File Name */}
            <div
              style={{
                fontSize: "44px",
                fontWeight: 700,
                color: "#f4f4f5",
                lineHeight: 1.2,
                wordBreak: "break-all",
              }}
            >
              {displayTitle}
            </div>

            {/* Subtext info */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                color: "#a1a1aa",
                fontSize: "18px",
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#22c55e"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Ready to download • Resumable & high-speed transfer</span>
            </div>
          </div>

          {/* Bottom Footer */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
              color: "#71717a",
              fontSize: "16px",
              fontWeight: 500,
              zIndex: 1,
            }}
          >
            <span>pushpostvault.com — Send and collect large files</span>
            <span>Zero account required • Auto-expiring links</span>
          </div>
        </div>
      ),
      {
        width: 1200,
        height: 630,
        headers: {
          "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
        },
      }
    );
  } catch (e: any) {
    return new Response(`Failed to generate OG image: ${e.message}`, {
      status: 500,
    });
  }
}
