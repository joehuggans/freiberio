/**
 * @file Root document for public and authenticated routes. Establish the language and
 * navigation providers shared by account and workspace screens.
 */

import type { Metadata, Viewport } from "next";
import "./globals.css";
import { NavigationProvider } from "@/components/navigation";
import { LanguageProvider } from "@/components/language-provider";
import { getLocale } from "@/lib/locale-server";
import { audienceDescription } from "@/lib/registration";
import { translator } from "@/lib/i18n";

/**
 * Use the request locale for the site description and keep icon paths aligned with
 * scripts/generate-icons.mjs.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = translator(await getLocale());
  return {
    applicationName: "Freiberio",
    appleWebApp: {
      capable: true,
      title: "Freiberio",
      statusBarStyle: "default",
    },
    icons: {
      icon: [
        { url: "/icons/favicon-96.png", type: "image/png", sizes: "96x96" },
        { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      ],
      apple: [{ url: "/apple-icon.png", type: "image/png", sizes: "180x180" }],
    },
    other: {
      "msapplication-TileColor": "#ffab78",
      "msapplication-TileImage": "/icons/tile-144.png",
      "msapplication-config": "/browserconfig.xml",
    },
    title: t("Freiberio · Time tracking and invoicing for Freiberufler in Germany"),
    description: t(audienceDescription),
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f9f8f6" },
    { media: "(prefers-color-scheme: dark)", color: "#222120" },
  ],
};

/**
 * Capture history state before hydration can overwrite it and apply the saved theme
 * before first paint. The browser providers then take over these preferences.
 */
export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script
          id="navigation-history"
          dangerouslySetInnerHTML={{
            __html:
              "window.__freiberioHistoryPosition=window.history.state?.freiberioHistoryPosition;",
          }}
        />
        <link rel="mask-icon" href="/icons/pinned-tab.svg" color="#ffab78" />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var theme=localStorage.getItem("freiberio-theme");if(theme==="light"||theme==="dark")document.documentElement.dataset.theme=theme;}catch{}`,
          }}
        />
      </head>
      <body>
        <LanguageProvider initialLocale={locale}>
          <NavigationProvider>{children}</NavigationProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
