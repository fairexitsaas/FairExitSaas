import type { MetadataRoute } from "next";

const SITE = "https://fairexit.io";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin",
        "/dashboard",
        "/report",
        "/r/",
        "/auth",
        "/login",
        "/signup",
        "/lawyer-request",
        "/api",
      ],
    },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
