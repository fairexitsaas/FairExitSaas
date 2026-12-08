// app/sitemap.ts: lists every region page Google should index (skips the noindex snapshots).
// Add your other pages (home, about, faq...) to the list at the bottom.
import type { MetadataRoute } from "next";
import fs from "fs";
import path from "path";

const SITE = "https://fairexit.io";
const DIR = path.join(process.cwd(), "content", "regions");

export default function sitemap(): MetadataRoute.Sitemap {
  const regions = ["us", "canada"].flatMap((c) =>
    fs.readdirSync(path.join(DIR, c)).filter((f) => f.endsWith(".json")).map((f) => {
      const d = JSON.parse(fs.readFileSync(path.join(DIR, c, f), "utf8"));
      return d.robots.includes("noindex") ? null : { url: SITE + d.path, lastModified: d.lastChecked };
    })
  ).filter(Boolean) as MetadataRoute.Sitemap;
  return [
    { url: SITE },
    { url: SITE + "/us/states" },
    { url: SITE + "/canada/provinces" },
    ...regions,
  ];
}
