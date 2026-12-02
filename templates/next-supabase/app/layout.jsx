import './globals.css';

export const metadata = {
  title: __APP_NAME_JSON__,
  description: 'Made with Petalship',
};

// suppressHydrationWarning on <html> and <body> only: browser add-ons (Grammarly, password
// managers) add their own attributes there before React starts. It covers just these two tags'
// own attributes, so real mismatches anywhere else in the app still show up.
export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-canvas text-ink antialiased" suppressHydrationWarning>{children}</body>
    </html>
  );
}
