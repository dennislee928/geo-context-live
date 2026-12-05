import type { Metadata } from "next";
import { EmailEmbed } from "@/components/EmailEmbed";

export const metadata: Metadata = {
  title: "Email embed",
  description: "Copy-ready code to show the live GeoContext dashboard in an email or web page.",
  robots: { index: false },
};

export default function EmailPage() {
  return (
    <main>
      <EmailEmbed />
    </main>
  );
}
