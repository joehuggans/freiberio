/**
 * @file Localised install metadata. Keep the start URL aligned with Home and the icon
 * sizes aligned with scripts/generate-icons.mjs.
 */

import type { MetadataRoute } from "next";
import { getLocale } from "@/lib/locale-server";
import { audienceDescription } from "@/lib/registration";
import { translator } from "@/lib/i18n";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const locale = await getLocale();
  const t = translator(locale);
  return {
    id: "/",
    name: "Freiberio",
    short_name: "Freiberio",
    description: t(audienceDescription),
    lang: locale,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f9f8f6",
    theme_color: "#ffab78",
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
        src: "/icons/maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
