import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  turbopack: {
    root: process.cwd(),
  },
  async rewrites() {
    const apiOrigin = `http://127.0.0.1:${process.env.API_PORT ?? "4000"}`;
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/healthz", destination: `${apiOrigin}/healthz` },
      { source: "/readyz", destination: `${apiOrigin}/readyz` },
    ];
  },
};

export default nextConfig;
