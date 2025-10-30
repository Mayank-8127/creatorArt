import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: "/home/jarvis/projects/creatorart/app",
  },
  experimental: {
    externalDir: true,
  },
};

export default nextConfig;
