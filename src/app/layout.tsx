import type { Metadata } from "next";
import { EB_Garamond, Open_Sans } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

// Everything you read is Open Sans; the SUper wordmark, headings, dates and scores are EB Garamond (font-brand).
const sans = Open_Sans({ subsets: ["latin", "cyrillic"], variable: "--font-open-sans" });
const brand = EB_Garamond({ subsets: ["latin", "cyrillic"], weight: ["500", "600", "700"], variable: "--font-garamond" });

const description = "Discover, build, and showcase your extracurricular portfolios.";

// Link previews (Telegram, Instagram, iMessage) need absolute URLs: the site's own address.
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "SUper | Extracurriculars, reimagined",
  description,
  openGraph: { title: "SUper", description, siteName: "SUper", type: "website" },
  twitter: { card: "summary_large_image", title: "SUper", description },
};

import { AuthProvider } from "@/components/auth-provider";
import { LanguageProvider } from "@/i18n/provider";
import { Toaster } from "@/components/ui/sonner";
import { AppDialogs } from "@/components/app-dialogs";
import { AppCheckNotice } from "@/components/app-check-notice";
import { ThemeWatcher } from "@/lib/theme";
import { THEME_SCRIPT } from "@/lib/theme-script";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: the theme script sets the .dark class before React hydrates.
    <html lang="en" className={cn("font-sans", sans.variable, brand.variable)} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="antialiased min-h-screen bg-background text-foreground selection:bg-primary/20">
        <AuthProvider>
          <LanguageProvider>
            {children}
            <Toaster />
            <AppCheckNotice />
            <AppDialogs />
            <ThemeWatcher />
          </LanguageProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
