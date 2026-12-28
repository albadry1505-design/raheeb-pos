import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Raheeb Burger — Cloud Management Portal (Read-Only)',
  description: 'Live read-only operational reports, tables, orders, shifts, and expenses for Raheeb Burger.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
