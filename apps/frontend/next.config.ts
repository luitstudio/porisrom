import path from "node:path";
import type { NextConfig } from "next";

// Conservative response-header baseline. Strict-Transport-Security and Content-Security-Policy are
// deliberately deferred until the HTTPS topology is confirmed and a policy is tested against Google
// OAuth, Cloudinary and Socket.IO. No code in this app uses the camera, microphone or geolocation.
export const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  outputFileTracingRoot: path.resolve(__dirname, "..", ".."),
  distDir: process.env.PORISROM_NEXT_DEV_DIST_DIR ?? ".next",
  experimental: {
    serverActions: {
      // Onboarding uploads selected files through Server Actions before
      // proxying them to the backend; five allowed 1 MB PDFs need multipart headroom.
      bodySizeLimit: "8mb",
    },
  },
  turbopack: {
    // Monorepo: the pnpm lockfile lives at the workspace root, not here, so
    // Turbopack's own root inference needs an explicit override.
    root: path.resolve(__dirname, "..", ".."),
  },
};

export default nextConfig;
