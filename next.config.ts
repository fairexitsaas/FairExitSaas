import type { NextConfig } from "next";
import { regionRedirects } from "./src/lib/region-redirects";

const nextConfig: NextConfig = {
  env: {
    PAYMENTS_MODE: process.env.PAYMENTS_MODE,
    EMAIL_MODE: process.env.EMAIL_MODE || 'mock',
  },
  /* config options here */
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  experimental: {
    agentUpgrade: "security",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: '/lawyer-request/:path*',
        headers: [
          {
            key: 'Referrer-Policy',
            value: 'no-referrer',
          },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: '/admin', destination: '/admin/overview', permanent: false },
      { source: "/pricing", destination: "/#paths", permanent: false },
      { source: "/how-it-works", destination: "/#how", permanent: false },
      { source: "/app", destination: "/#app", permanent: false },
      { source: "/faq.html", destination: "/#faq", permanent: false },
      { source: "/about.html", destination: "/#about", permanent: false },
      { source: "/blog/index.html", destination: "/#why", permanent: false },
      { source: "/demo-v3.html", destination: "/#hero", permanent: false },
      { source: "/index-v3.html", destination: "/", permanent: false },
      ...regionRedirects,
    ];
  },
};

export default nextConfig;
