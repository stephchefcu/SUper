import type { Metadata, Viewport } from "next";
import { Inter, Unbounded } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

// The SUper wordmark, page titles, dates and scores are Unbounded (font-brand); everything you read is Inter.
const sans = Inter({ subsets: ["latin", "cyrillic"], variable: "--font-inter" });
const brand = Unbounded({ subsets: ["latin", "cyrillic"], weight: "700", variable: "--font-unbounded" });

const description = "Discover, build, and showcase your extracurricular portfolios.";

// Link previews (Telegram, Instagram, iMessage) need absolute URLs: the site's own address.
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "SUper | Extracurriculars, reimagined",
  description,
  openGraph: { title: "SUper", description, siteName: "SUper", type: "website" },
  twitter: { card: "summary_large_image", title: "SUper", description },
};

// Phones: the page runs edge to edge (under the iPhone home indicator and, in landscape, beside the
// notch), so env(safe-area-inset-*) has real values; the bottom tab bar and sheets pad themselves with them.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FFFFFF",
};

import { AuthProvider } from "@/components/auth-provider";
import { LanguageProvider } from "@/i18n/provider";
import { Toaster } from "@/components/ui/sonner";
import { AppDialogs } from "@/components/app-dialogs";
import { AppCheckNotice } from "@/components/app-check-notice";
import { AccountLoadNotice } from "@/components/account-load-notice";
import { DEFAULT_LOCALE, LANGUAGE_HOLD_ID, SHOWN_LOCALES } from "@/i18n/locales";

// Pages are built in English. A student who chose Uzbek or Russian on this device would see English
// until their language loads, so the page stays hidden until then (LanguageProvider shows it), or
// for 2 seconds at most, after which it shows in English and switches when the language arrives.
const HELD = SHOWN_LOCALES.filter((l) => l !== DEFAULT_LOCALE);
const HOLD_FOR_LANGUAGE = `try{var l=localStorage.getItem("super.locale");if(${JSON.stringify(HELD)}.indexOf(l)>=0){var s=document.createElement("style");s.id="${LANGUAGE_HOLD_ID}";s.textContent="body{visibility:hidden}";document.head.appendChild(s);setTimeout(function(){s.remove()},2000)}}catch(e){}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={cn("font-sans", sans.variable, brand.variable)}>
      <head>
        {HELD.length > 0 && <script dangerouslySetInnerHTML={{ __html: HOLD_FOR_LANGUAGE }} />}
      </head>
      <body className="antialiased min-h-screen bg-background text-foreground selection:bg-primary/20">
        <AuthProvider>
          <LanguageProvider>
            {children}
            <Toaster />
            <AccountLoadNotice />
            <AppCheckNotice />
            <AppDialogs />
          </LanguageProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
