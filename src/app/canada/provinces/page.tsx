import RegionHub from "@/components/RegionHub";

export const metadata = {
  title: "Severance rules by province",
  description: "Severance, termination pay and notice rules for every Canadian province and federally regulated jobs, each linked to its official source.",
  alternates: { canonical: "https://fairexit.io/canada/provinces" },
  robots: { index: true, follow: true },
};

export default function Page() {
  return <RegionHub country="CA" />;
}
