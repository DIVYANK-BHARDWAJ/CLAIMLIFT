import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "CLAIMLIFT — Autonomous Stellar Payment Recovery (Testnet)",
  description:
    "Diagnose blocked Stellar claimable balances, compare deterministic recovery options, coordinate dual-signature settlement, and verify ledger receipts.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark`}>
      <body className="bg-canvas font-sans text-ink antialiased">
        <DashboardShell>{children}</DashboardShell>
      </body>
    </html>
  );
}
