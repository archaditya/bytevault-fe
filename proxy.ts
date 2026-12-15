import { isIP } from "node:net";
import { NextRequest, NextResponse } from "next/server";

// This runs before API rewrites. Never attest the caller-controlled XFF chain.
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("x-bytevault-client-ip");
  headers.delete("x-bytevault-proxy-secret");

  const secret = process.env.FRONTEND_PROXY_SECRET;
  const platformIP = request.headers.get("x-vercel-forwarded-for")?.trim();
  // Only use Vercel's platform header inside its deployment runtime. Other
  // hosting environments retain the backend's configured proxy/direct fallback.
  if (process.env.VERCEL === "1" && secret && secret.length >= 32 &&
      platformIP && isIP(platformIP)) {
    headers.set("x-bytevault-client-ip", platformIP);
    headers.set("x-bytevault-proxy-secret", secret);
  }

  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/api/:path*"] };
