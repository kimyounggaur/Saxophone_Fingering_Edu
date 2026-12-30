import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

const title = "SaxHands — 색소폰 운지법 배우기";
const description = "두 손의 움직임을 보며 B♭3부터 F♯6까지 익히는 오프라인 색소폰 운지 학습 앱";

const baseMetadata: Metadata = {
  title,
  description,
  applicationName: "SaxHands",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "SaxHands",
  },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

const HOST_PATTERN = /^(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::\d{1,5})?$/;

const THEME_INIT_SCRIPT = `try{var s=JSON.parse(localStorage.getItem("saxhands.settings.v1")||"null");if(s&&(s.theme==="light"||s.theme==="dark"||s.theme==="system")){document.documentElement.dataset.theme=s.theme;}}catch(e){}`;

function resolveMetadataOrigin(requestHeaders: Headers): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.origin;
    } catch {
      // Ignore malformed env var and fall back to validated request headers.
    }
  }
  const rawHost = (requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "")
    .split(",")[0]
    ?.trim();
  const host = rawHost && HOST_PATTERN.test(rawHost) ? rawHost : "localhost:3000";
  const rawProto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const protocol = rawProto === "http" || rawProto === "https"
    ? rawProto
    : host.startsWith("localhost") || host.startsWith("127.0.0.1") || host.startsWith("[::1]")
      ? "http"
      : "https";
  return `${protocol}://${host}`;
}

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const socialImage = `${resolveMetadataOrigin(requestHeaders)}/og.png`;

  return {
    ...baseMetadata,
    openGraph: {
      title,
      description,
      siteName: "SaxHands",
      locale: "ko_KR",
      type: "website",
      images: [{ url: socialImage, width: 1731, height: 909, alt: "SaxHands — 두 손으로 익히는 색소폰 운지" }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [socialImage],
    },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4efdf" },
    { media: "(prefers-color-scheme: dark)", color: "#171b1a" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" data-theme="system" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
