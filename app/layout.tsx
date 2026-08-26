import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SLAX STUDIO',
  description: 'A private, browser-local audio editing and processing studio.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
