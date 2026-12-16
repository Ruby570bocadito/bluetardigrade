import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "bluetardigrade · Consola SOC",
  description:
    "Consola de operaciones de seguridad en tiempo real: telemetría del sensor, reglas YAML, triage de alertas MITRE ATT&CK y export JSONL/CSV.",
  keywords: ["EDR", "detección de amenazas", "SOC", "MITRE ATT&CK", "telemetría"],
  // installable app (app/manifest.ts, start page /)
  appleWebApp: { capable: true, title: "bluetardigrade", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

// the phone view draws under the notch (env(safe-area-inset-*)); the
// browser chrome takes the sign-in page's night navy
export const viewport: Viewport = {
  themeColor: "#0b1220",
  viewportFit: "cover",
};

// The command center has one dark theme: the html carries `dark` from the
// server, with no theme script (a light choice stored by the classic
// console, or a light OS, no longer changes it).

// LANG boot (IDEA-10): resolves the document language before the first
// paint so assistive tech never announces the wrong one. Stored choice
// wins; without one, the browser preference decides; Spanish is the
// default. The same key is what the I18nProvider writes; the React text
// itself catches up right after hydration (the provider applies the
// stored choice on mount). Inline because it must run before any paint;
// the access proxy's per-request nonce (src/proxy.ts) is what makes that
// legal under the production CSP.
const langBoot = `(function(){try{var s=localStorage.getItem('bt-lang');var l=(s==='es'||s==='en')?s:((navigator.language||'').toLowerCase().indexOf('en')===0?'en':'es');document.documentElement.lang=l;}catch(e){}})()`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Minted per request by the access proxy; the CSP nonce signs the
  // inline language boot (the only hand-written script in the tree).
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="es" className="dark" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: langBoot }} />
        {children}
      </body>
    </html>
  );
}
