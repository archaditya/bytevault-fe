import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const size = searchParams.get("size") || "";
    const type = (searchParams.get("type") || "FILE").toUpperCase().slice(0, 8);
    const uploadPending = searchParams.get("status") === "uploading";

    const isFolder = type === "FOLDER";

    return new ImageResponse(
      (
        <div
          style={{
            height: "100%",
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#0c0c0f",
            fontFamily:
              "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
            position: "relative",
          }}
        >
          {/* Subtle centered glow */}
          <div
            style={{
              position: "absolute",
              width: "460px",
              height: "460px",
              borderRadius: "50%",
              background:
                "radial-gradient(circle, rgba(249, 115, 22, 0.16) 0%, rgba(12, 12, 15, 0) 70%)",
            }}
          />

          {/* Center-safe 520x520 emblem container (never cropped in 1:1 or 16:9) */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "24px",
              width: "440px",
              height: "440px",
              borderRadius: "40px",
              backgroundColor: "#141418",
              border: "1px solid #27272a",
              padding: "40px",
            }}
          >
            {/* File / Folder Icon */}
            <div
              style={{
                width: "136px",
                height: "136px",
                borderRadius: "32px",
                backgroundColor: "rgba(249, 115, 22, 0.12)",
                border: "2px solid rgba(249, 115, 22, 0.35)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {isFolder ? (
                <svg
                  width="68"
                  height="68"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#f97316"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
                </svg>
              ) : (
                <svg
                  width="68"
                  height="68"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#f97316"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
                  <path d="M14 2v4a2 2 0 0 0 2 2h4" />
                </svg>
              )}
            </div>

            {/* Type Badge + Size */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
              }}
            >
              <div
                style={{
                  padding: "8px 22px",
                  borderRadius: "10px",
                  backgroundColor: "#f97316",
                  color: "#09090b",
                  fontSize: "24px",
                  fontWeight: 800,
                  letterSpacing: "0.5px",
                }}
              >
                {uploadPending ? "UPLOAD PENDING" : type}
              </div>

              {size ? (
                <div
                  style={{
                    padding: "8px 18px",
                    borderRadius: "10px",
                    backgroundColor: "#27272a",
                    color: "#e4e4e7",
                    fontSize: "22px",
                    fontWeight: 600,
                  }}
                >
                  {size}
                </div>
              ) : null}
            </div>

            {/* Brand Mark */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                marginTop: "8px",
              }}
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#f97316"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
              </svg>
              <span
                style={{
                  fontSize: "22px",
                  fontWeight: 700,
                  color: "#a1a1aa",
                  letterSpacing: "-0.3px",
                }}
              >
                PushPost<span style={{ color: "#f97316" }}>Vault</span>
              </span>
            </div>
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
