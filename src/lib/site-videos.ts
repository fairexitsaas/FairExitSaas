import type { CountryCode } from "@/context/CountryContext";

export const SITE_VIDEO_FILES = {
  homepage: {
    CA: "1 Homepage - CANADA.mp4",
    US: "1 Homepage - US.mp4",
  },
  seeWhatsInside: {
    CA: "2 See whats inside - CANADA.mp4",
    US: "2 See whats inside - US.mp4",
  },
  reportPage: {
    CA: "3 Report page - CANADA.mp4",
    US: "3 Report page - US.mp4",
  },
  lawyerPartnership: {
    CA: "4 Lawyers page - CANADA.mp4",
    US: "4 Attorneys page - US.mp4",
  },
} as const;

export type SiteVideoPlacement = keyof typeof SITE_VIDEO_FILES;

/** Return the encoded `/videos/...` public URL for a placement and country. */
export function getSiteVideoPath(
  placement: SiteVideoPlacement,
  country: CountryCode,
): string {
  const filename = SITE_VIDEO_FILES[placement][country];
  return `/videos/${encodeURIComponent(filename)}`;
}

/** Return the encoded `/videos/Thumbnails/...` public URL for a placement and country. */
export function getSiteVideoPosterPath(
  placement: SiteVideoPlacement,
  country: CountryCode,
): string {
  const filename = SITE_VIDEO_FILES[placement][country].replace(/\.mp4$/i, ".jpg");
  return `/videos/Thumbnails/${encodeURIComponent(filename)}`;
}
