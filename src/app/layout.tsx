import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import stylesheets from '@/data/stylesheets.json';

export const metadata: Metadata = {
  title: 'Care Guide BD | Home Care & Digital Outsourcing Partner',
  description:
    'Care Guide BD provides dedicated back-office support, digital marketing, SEO, web development, and healthcare coordination services.',
  manifest: '/manifest.webmanifest',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const sheets = stylesheets as string[];
  return (
    <html lang="en">
      <head>
        {sheets.map((href) => (
          <link key={href} rel="stylesheet" href={href} />
        ))}
      </head>
      <body>{children}</body>
    </html>
  );
}
