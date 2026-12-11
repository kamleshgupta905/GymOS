import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { LoadingBar } from "@/components/ui/loading-bar";
import { Toaster } from "@/components/ui/toaster";
import { createLogger } from "@/lib/logger";
import {
  APP_NAME,
  APP_TITLE,
  APP_DESCRIPTION,
  APP_SHARE_DESCRIPTION,
  OG_IMAGE_PATH,
  buildOgImageMetadata,
  getMetadataBaseUrl,
} from "@/lib/site-config";

const logger = createLogger("app");

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const METADATA_BASE = getMetadataBaseUrl();
const BASE_URL_ORIGIN = METADATA_BASE.toString().replace(/\/+$/, "");

export const metadata: Metadata = {
  metadataBase: METADATA_BASE,
  title: APP_TITLE,
  description: APP_SHARE_DESCRIPTION,
  manifest: "/manifest.webmanifest",
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: `${BASE_URL_ORIGIN}/`,
    siteName: APP_NAME,
    title: APP_TITLE,
    description: APP_SHARE_DESCRIPTION,
    images: [buildOgImageMetadata(`${APP_NAME} — ${APP_DESCRIPTION}`)],
  },
  twitter: {
    card: "summary_large_image",
    title: APP_TITLE,
    description: APP_SHARE_DESCRIPTION,
    images: [`${BASE_URL_ORIGIN}${OG_IMAGE_PATH}`],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: APP_NAME,
  },
  icons: {
    icon: "/brand/gymos-favicon-v2.ico",
    shortcut: "/brand/gymos-favicon-v2.ico",
    apple: "/brand/gymos-icon-192-v2.png",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Initialize error monitoring on server side only
  if (typeof window === 'undefined' && process.env.NODE_ENV === 'development') {
    try {
      const { ErrorMonitor } = await import("@/lib/error-monitor");
      const monitor = ErrorMonitor.getInstance();
      if (!monitor.isRunning) {
        await monitor.start();
      }
    } catch (error) {
      logger.error("Failed to start error monitor:", error as Error);
    }
  }

  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <link rel="image_src" href={`${BASE_URL_ORIGIN}${OG_IMAGE_PATH}`} />
        {/* Keep the app light even when an older version saved dark mode. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `document.documentElement.classList.remove("dark");document.documentElement.style.colorScheme="light";try{localStorage.removeItem("theme")}catch(e){};window.addEventListener("error",function(e){var t=e.target;if(!t||!((t.tagName==="LINK"&&t.rel==="stylesheet")||t.tagName==="SCRIPT"))return;var u=t.src||t.href||"";if(u.indexOf("/_next/")===-1)return;try{var n=Date.now();if(n-Number(sessionStorage.getItem("gymos-asset-recovery")||0)<300000)return;sessionStorage.setItem("gymos-asset-recovery",String(n));var url=new URL(location.href);url.searchParams.set("_assets",String(n));location.replace(url.href)}catch(x){}},true);`,
          }}
        />
      </head>
      <body className={`${inter.className} font-sans`}>
        <LoadingBar />
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
