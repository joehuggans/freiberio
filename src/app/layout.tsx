import type { Metadata, Viewport } from "next";
import "./globals.css";
import { NavigationProvider } from "@/components/navigation";
export const metadata: Metadata = {
  applicationName: "Freiberio",
  appleWebApp: { capable: true, title: "Freiberio", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/icons/favicon-96.png", type: "image/png", sizes: "96x96" },
      { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
    ],
    apple: [{ url: "/apple-icon.png", type: "image/png", sizes: "180x180" }],
  },
  other: {
    "msapplication-TileColor": "#2475bf",
    "msapplication-TileImage": "/icons/tile-144.png",
    "msapplication-config": "/browserconfig.xml",
  },
  title: "Freiberio · Free time tracking and invoicing",
  description:
    "Free time tracking and invoicing for freelancers in Germany. Manage clients, hourly rates and VAT, and export invoices as PDF.",
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#edf4fc" },
    { media: "(prefers-color-scheme: dark)", color: "#15243a" },
  ],
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          id="navigation-history"
          dangerouslySetInnerHTML={{
            __html:
              "window.__freiberioHistoryPosition=window.history.state?.freiberioHistoryPosition;",
          }}
        />
        <link rel="mask-icon" href="/icons/pinned-tab.svg" color="#2475bf" />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var theme=localStorage.getItem("freiberio-theme");if(theme==="light"||theme==="dark")document.documentElement.dataset.theme=theme;}catch{}`,
          }}
        />
      </head>
      <body>
        <NavigationProvider>{children}</NavigationProvider>
      </body>
    </html>
  );
}
