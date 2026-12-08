import { defineConfig } from 'vite';

/**
 * The web view is a single page served from `dist/client`, with three.js and
 * the font bundled in — a Devvit post cannot reach out to a CDN.
 */
export default defineConfig({
  root: 'src/client',
  // Splash art for the post cards. Copied through untouched, because Reddit
  // resolves `backgroundUri` against the client directory by name.
  publicDir: 'public',
  // Relative asset URLs: the web view is not guaranteed to be served from the
  // domain root, and absolute "/assets/..." paths 404 into a blank page there.
  base: './',
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
