import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://calculatorblackscholes.com',
  // Pages keep their addresses: src/pages/about.astro becomes /about.html
  build: { format: 'file' },
  // Remove only the white space that does not change how a page looks
  compressHTML: true,
  devToolbar: { enabled: false },
  // Write styles that older phones understand too (iOS 14 and later)
  vite: { build: { cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'] } }
});
