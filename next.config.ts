import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PostHog API paths use trailing slashes (e.g. /ingest/decide/); Next's
  // trailing-slash redirect would break them, so it stays off.
  skipTrailingSlashRedirect: true,
  // PostHog rides our own domain so content blockers don't drop it.
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
    ];
  },
};

export default nextConfig;
