import type { Metadata } from 'next';
import '@/styles/tokens.css';
import './globals.css';
import { Providers } from '@/components/providers';

export const metadata: Metadata = {
  title: 'Weather Monitoring Portal — Sydney Metro M1',
  description:
    'Design prototype of the weather monitoring and alerting portal for the Sydney Metro M1 line. Demonstration data only.',
  // It shows live-looking readings for a named rail corridor: keep it out of search.
  robots: { index: false, follow: false },
  // Added to a Home Screen it opens like an app — and on iPhone may then show alerts.
  appleWebApp: { capable: true, title: 'MTS Weather', statusBarStyle: 'default' },
  icons: { icon: '/icon-192.png', apple: '/apple-icon.png' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU" suppressHydrationWarning>
      <body className="font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
