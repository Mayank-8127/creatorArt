import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";
import { Darker_Grotesque, Kalam } from "next/font/google";
import { NavBar } from "@/app/components/NavBar";

const DarkerGrotesque = Darker_Grotesque({
  subsets: ["latin"],
  variable: "--font-darker-grotesque",
});

const kalam = Kalam({
  subsets: ["latin"],
  weight: ["300", "400", "700"],
  variable: "--font-kalam",
});

export const metadata: Metadata = {
  title: "CreatorArt",
  description: "Collaborative Solana-powered art canvases for creators and communities.",
  openGraph: {
    title: "CreatorArt",
    description: "Collaborative Solana-powered art canvases for creators and communities.",
    images: ["/hero-visual.svg"],
  },
  twitter: {
    card: "summary_large_image",
    title: "CreatorArt",
    description: "Collaborative Solana-powered art canvases for creators and communities.",
    images: ["/hero-visual.svg"],
  },
  icons: {
    icon: "/hero-visual-icon.svg",
    shortcut: "/hero-visual-icon.svg",
    apple: "/hero-visual-icon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${DarkerGrotesque.variable} ${kalam.variable} bg-slate-950 text-cyan-100 antialiased`}>
        <Providers>
          <div className="relative flex min-h-screen flex-col bg-slate-950">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,rgba(34,211,238,0.08),transparent_55%)]" aria-hidden="true" />
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(14,116,144,0.09),transparent_60%)]" aria-hidden="true" />
            <div className="relative z-10 flex min-h-screen flex-col">
              <NavBar />
              <div className="flex-1 pt-8">{children}</div>
            </div>
          </div>
        </Providers>
      </body>
    </html>
  );
}
