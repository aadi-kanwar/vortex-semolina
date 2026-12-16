import type { Metadata } from "next";
import localFont from "next/font/local";
import { Providers } from "@/components/providers";
import "./globals.css";

// DECISION: fonts ship with the app (variable woff2, Latin, SIL OFL) instead of next/font/google,
// whose download from Google Fonts at build time intermittently crashed Vercel builds.
const inter = localFont({ src: "./fonts/inter-latin-var.woff2", weight: "100 900", variable: "--font-inter", display: "swap" });
// Display face for the Vortex wordmark and page titles: geometric, like the mark.
const sora = localFont({ src: "./fonts/sora-latin-var.woff2", weight: "100 800", variable: "--font-sora", display: "swap" });

export const metadata: Metadata = { title: { default: "Vortex", template: "%s · Vortex" }, description: "Vortex: lead tracking for the outreach team" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${sora.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
