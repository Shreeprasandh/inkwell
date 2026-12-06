import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "INKWELL // ASCII Arcade",
  description: "10-game reactive ASCII arcade — Pass & Play, Luna Engine, and Local Ollama.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased dark">
      <body className="min-h-full bg-[#07080c] text-[#e6e4dd] font-mono flex flex-col">
        {children}
      </body>
    </html>
  );
}
