import type { NextConfig } from "next";

/**
 * 두 가지 빌드 모드
 * 1) 서버 모드 (npm run dev / npm run build && npm start / Vercel)
 *    - /api/ai/* 라우트가 동작. 서버 환경변수 ANTHROPIC_API_KEY가 있으면 Claude가 미디어데이·중계를 씀
 * 2) 정적 모드 (npm run build:pages, GitHub Pages)
 *    - STATIC_EXPORT=1 로 HTML만 내보냄. API 라우트는 빌드에서 빠지고, 게임은 템플릿으로 동작
 *    - 키는 어떤 경우에도 브라우저 번들에 들어가지 않음 (NEXT_PUBLIC_ 접두사 없는 서버 전용 변수)
 *
 * GitHub Pages는 저장소 이름이 주소에 붙으므로(https://<user>.github.io/<repo>/) BASE_PATH=/<repo> 를 넘깁니다.
 */
const basePath = process.env.BASE_PATH || "";
const staticExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  ...(staticExport ? { output: "export" as const } : {}),
  basePath,
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
    NEXT_PUBLIC_STATIC_EXPORT: staticExport ? "1" : "0",
  },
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
