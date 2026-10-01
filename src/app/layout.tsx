import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "SUper | Extracurriculars, reimagined",
  description: "Discover, build, and showcase your extracurricular portfolios.",
};

import { AuthProvider } from "@/components/auth-provider";
import { Toaster } from "@/components/ui/sonner";
import { AppDialogs } from "@/components/app-dialogs";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={cn("font-sans", inter.variable)}>
      <body className="antialiased min-h-screen bg-background text-foreground selection:bg-primary/20">
        <AuthProvider>
          {children}
          <Toaster />
          <AppDialogs />
        </AuthProvider>
      </body>
    </html>
  );
}
