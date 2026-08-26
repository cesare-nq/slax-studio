import type { Metadata } from 'next';
import './globals.css';

const siteUrl = 'https://slax-studio.cesare-nq.workers.dev';
const description = 'Make the track sound the way you want—slow it down, add reverb, boost the bass, raise the volume, and export locally from your browser.';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: 'SLAX STUDIO — Slowed + Reverb & Bass Boost',
  description,
  applicationName: 'SLAX STUDIO',
  creator: 'cesare.nq',
  keywords: [
    'slowed and reverb',
    'bass boost',
    'audio boost',
    'online audio editor',
    'volume booster',
    'pitch shifter',
    'audio trimmer',
  ],
  alternates: { canonical: '/' },
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website',
    url: siteUrl,
    siteName: 'SLAX STUDIO',
    title: 'SLAX STUDIO — Slowed + Reverb & Bass Boost',
    description,
  },
  twitter: {
    card: 'summary',
    title: 'SLAX STUDIO — Slowed + Reverb & Bass Boost',
    description,
  },
};

const structuredData = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'SLAX STUDIO',
  alternateName: 'SLAX Audio Studio',
  url: siteUrl,
  description,
  applicationCategory: 'MultimediaApplication',
  operatingSystem: 'Any',
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
  featureList: [
    'Slowed and reverb audio editing',
    'Bass boost and volume boost',
    'Pitch shifting',
    'Waveform trimming and cropping',
    'Local WAV export',
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
        {children}
      </body>
    </html>
  );
}
