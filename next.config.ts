import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/api/analyze": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/generate": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/wave": ["./node_modules/ffmpeg-static/ffmpeg"],
  },
};

export default nextConfig;
