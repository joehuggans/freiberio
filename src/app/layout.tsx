import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  applicationName: "Freiberio",
  title: "Freiberio · Simple, free time tracking",
  description:
    "Simple, free time tracking for freelancers in Germany. Manage your clients, projects and billable hours with Freiberio.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var theme=localStorage.getItem("freiberio-theme");if(theme==="light"||theme==="dark")document.documentElement.dataset.theme=theme;}catch{}`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
