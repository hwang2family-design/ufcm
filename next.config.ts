import type { NextConfig } from "next";

/**
 * GitHub Pages 배포용 정적 export.
 * 저장소 이름이 주소에 붙으므로(https://<user>.github.io/<repo>/) 빌드 시 BASE_PATH=/<repo> 를 넘깁니다.
 * 로컬 개발(npm run dev)에서는 비워 두면 됩니다.
 */
const basePath = process.env.BASE_PATH || "";

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  images: { unoptimized: true },
  trailingSlash: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
