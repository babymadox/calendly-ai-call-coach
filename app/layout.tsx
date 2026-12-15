import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Calendly Coach', template: '%s · Calendly Coach' },
  description: 'Scheduling with a goal-driven AI call coach: book, record, and get a scorecard and action plan for every call.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
