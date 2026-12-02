// This app lives in its own folder, so Next.js should look no higher up for settings.
const config = {
  turbopack: { root: import.meta.dirname },
  outputFileTracingRoot: import.meta.dirname,
  // No floating "N" badge in the preview: Petalship shows problems in its own words.
  devIndicators: false,
};

export default config;
