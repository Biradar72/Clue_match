import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "ClueMatch — Secure Business Matching & Enrichment",
  description:
    "Security-first, storage-optimized business matching and enrichment platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "2rem" }}>
        {children}
      </body>
    </html>
  );
}
