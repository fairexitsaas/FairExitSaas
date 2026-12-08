import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Next steps | FairExit",
  description: "Tell us which kinds of help would be useful after a severance offer: career coaching, resume help, job search, money planning and benefits cover.",
};

export default function NextStepsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
