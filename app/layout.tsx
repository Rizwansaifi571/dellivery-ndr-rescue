import type { Metadata, Viewport } from 'next';
import { Anek_Devanagari, Anek_Latin, Anek_Tamil } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

// One type family in three scripts, so that all four languages look like one design. next/font serves the files from our own
// address. Hindi and Tamil letters are loaded only by pages that show them.
const latin = Anek_Latin({ subsets: ['latin'], axes: ['wdth'], variable: '--font-latin' });
const devanagari = Anek_Devanagari({ subsets: ['devanagari'], variable: '--font-devanagari', preload: false, adjustFontFallback: false });
const tamil = Anek_Tamil({ subsets: ['tamil'], variable: '--font-tamil', preload: false, adjustFontFallback: false });

export const metadata: Metadata = {
  title: { default: 'Dellivery NDR Rescue', template: '%s · NDR Rescue' },
  description: 'An assistant that fixes failed deliveries in chat and writes the result back to the TMS.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0f1b2d' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${latin.variable} ${devanagari.variable} ${tamil.variable}`}>
      <body>{children}</body>
    </html>
  );
}
