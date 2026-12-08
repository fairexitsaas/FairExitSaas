// app/canada/[province]/page.tsx: builds all 10 /canada/<province> pages from the JSON files.
import { notFound } from "next/navigation";
// Written for Next.js 15+. On Next 14: change Params to { province: string } (the awaits can stay).
type Params = Promise<{ province: string }>;
export const instant = false;
import RegionGuide, { allSlugs, loadRegion, regionMetadata } from "@/components/RegionGuide";

export function generateStaticParams() {
  return allSlugs("canada").map((province) => ({ province }));
}
export async function generateMetadata({ params }: { params: Params }) {
  const d = loadRegion("canada", (await params).province);
  return d ? regionMetadata(d) : {};
}
export default async function Page({ params }: { params: Params }) {
  const d = loadRegion("canada", (await params).province);
  if (!d) notFound();
  return <RegionGuide data={d} />;
}
