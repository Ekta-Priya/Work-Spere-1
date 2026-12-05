import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  turbopack: {
    root: process.cwd(),
  },
  async rewrites() {
    const apiPort = process.env.API_PORT?.trim() || "4000";
    const apiOrigin = `http://127.0.0.1:${apiPort}`;
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/healthz", destination: `${apiOrigin}/healthz` },
      { source: "/readyz", destination: `${apiOrigin}/readyz` },
    ];
  },
};

export default nextConfig;
