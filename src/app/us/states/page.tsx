import RegionHub from "@/components/RegionHub";

export const metadata = {
  title: "Severance and layoff rules by state",
  description: "Layoff, severance, final-pay and vacation rules for all 50 US states, each linked to its official source.",
  alternates: { canonical: "https://fairexit.io/us/states" },
  robots: { index: true, follow: true },
};

export default function Page() {
  return <RegionHub country="US" />;
}
