// app/us/[state]/page.tsx: builds /us/federal and all 50 /us/<state> pages from the JSON files.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import RegionGuide, { allSlugs, loadRegion, regionMetadata, type RegionData } from "@/components/RegionGuide";
import { detectRegion } from "@/components/regions";

type Params = Promise<{ state: string }>;
export const instant = false;

export function generateStaticParams() {
  return allSlugs("us").map((state) => ({ state }));
}
export async function generateMetadata({ params }: { params: Params }) {
  const d = loadRegion("us", (await params).state);
  return d ? regionMetadata(d) : {};
}

// Only the federal page needs the visitor's state. Reading headers() is runtime data, so it lives
// inside <Suspense>: the page shell is prerendered, and the dropdown is pre-selected once headers arrive.
async function FederalWithDetected({ data }: { data: RegionData }) {
  const h = await headers();
  const detected = detectRegion(h.get("x-vercel-ip-country"), h.get("x-vercel-ip-country-region"), "US");
  return <RegionGuide data={data} detected={detected} />;
}

export default async function Page({ params }: { params: Params }) {
  const d = loadRegion("us", (await params).state);
  if (!d) notFound();
  if (d.kind === "federal") {
    return (
      <Suspense fallback={<RegionGuide data={d} />}>
        <FederalWithDetected data={d} />
      </Suspense>
    );
  }
  return <RegionGuide data={d} />;
}
