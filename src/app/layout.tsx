import type { Metadata, Viewport } from "next";
import { Geist_Mono } from "next/font/google";
import { PwaRegistrar } from "@/components/PwaRegistrar";
import { GAMES } from "@/lib/games/registry";
import "./globals.css";

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://playinkwell.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: "INKWELL — ASCII Arcade",
  description:
    `${GAMES.length}-game reactive ASCII arcade — Solo AI, Pass & Play, Local Ollama, and Global Online Multiplayer.`,
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: "INKWELL — ASCII Arcade",
    description:
      `${GAMES.length} classic board, card, strategy, paper, mind, and 60fps arcade games — Solo AI, Pass & Play, Daily Seeds, and Global Online Multiplayer.`,
    url: APP_URL,
    siteName: "INKWELL",
    type: "website",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "INKWELL ASCII Arcade" }],
  },
  twitter: {
    card: "summary",
    title: "INKWELL — ASCII Arcade",
    description: `${GAMES.length} playable ASCII classics — Solo AI, Pass & Play, Daily Seeds & Global Online Rooms.`,
    images: ["/icons/icon-512.png"],
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "INKWELL",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#070707",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`antialiased dark ${geistMono.variable}`}>
      <body className="min-h-dvh bg-[#070707] text-[#ededed] font-mono flex flex-col safe-area-shell">
        <PwaRegistrar />
        {children}
      </body>
    </html>
  );
}
