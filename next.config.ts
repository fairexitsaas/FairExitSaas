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
    const noIndexHeader = {
      key: 'X-Robots-Tag',
      value: 'noindex, nofollow',
    };
    return [
      {
        source: '/lawyer-request/:path*',
        headers: [
          {
            key: 'Referrer-Policy',
            value: 'no-referrer',
          },
          noIndexHeader,
        ],
      },
      { source: '/lawyer-request', headers: [noIndexHeader] },
      { source: '/admin', headers: [noIndexHeader] },
      { source: '/admin/:path*', headers: [noIndexHeader] },
      { source: '/dashboard', headers: [noIndexHeader] },
      { source: '/report', headers: [noIndexHeader] },
      { source: '/report/:path*', headers: [noIndexHeader] },
      { source: '/r/:path*', headers: [noIndexHeader] },
      { source: '/auth/:path*', headers: [noIndexHeader] },
      { source: '/login', headers: [noIndexHeader] },
      { source: '/signup', headers: [noIndexHeader] },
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
