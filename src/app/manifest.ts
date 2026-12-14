import type { MetadataRoute } from "next";
import { GAMES } from "@/lib/games/registry";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "INKWELL — ASCII Arcade",
    short_name: "INKWELL",
    description:
      `${GAMES.length}-game reactive ASCII arcade — Solo AI, Pass & Play, Local Ollama, and Global Online Multiplayer.`,
    start_url: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#070707",
    theme_color: "#070707",
    categories: ["games", "entertainment"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
