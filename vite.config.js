import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import viteCompression from 'vite-plugin-compression';
import { readFileSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { emitStaticSeoAssets } from './src/seo/staticHtmlGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Plugin لإنشاء sitemaps وملفات HTML الثابتة لكل مسار ولغة أثناء البناء
const seoBuildPlugin = {
  name: 'seo-static-build-generator',
  closeBundle() {
    const distPath = resolve(__dirname, 'dist');
    const templateHtml = readFileSync(resolve(distPath, 'index.html'), 'utf8');
    const { generatedPages } = emitStaticSeoAssets(distPath, templateHtml);
    console.log(`✅ Generated sitemap index, static sitemap, and ${generatedPages} localized HTML routes`);
  },
};

export default defineConfig({
  plugins: [
    react(), 
    seoBuildPlugin,
    viteCompression({
      algorithm: 'gzip',
      ext: '.gz',
      threshold: 1024
    }),
    viteCompression({
      algorithm: 'brotliCompress',
      ext: '.br',
      threshold: 1024
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = String(id || '').replace(/\\/g, '/');
          if (normalizedId.includes('node_modules')) {
            // React core — أساس التطبيق
            if (
              normalizedId.includes('/react/')
              || normalizedId.includes('/react-dom/')
              || normalizedId.includes('/react-router')
              || normalizedId.includes('/scheduler/')
            ) {
              return 'vendor';
            }
            // Note: recharts / d3-* are intentionally NOT forced into a manualChunk
            // because AdminAnalyticsTab and AdminGrowthTab are React.lazy() routes;
            // natural async chunk splitting prevents Rolldown from preloading charts on index.html.
            // حركات
            if (normalizedId.includes('framer-motion') || normalizedId.includes('popmotion') || normalizedId.includes('hey-listen')) {
              return 'animations';
            }
            // أيقونات
            if (normalizedId.includes('lucide-react')) {
              return 'icons';
            }
            // فيديو مباشر
            if (normalizedId.includes('@livekit') || normalizedId.includes('livekit-client')) {
              return 'livekit';
            }
            // PDF وتصدير
            if (normalizedId.includes('jspdf') || normalizedId.includes('html2canvas') || normalizedId.includes('qrcode')) {
              return 'pdf-export';
            }
            // تحقق بيانات
            if (normalizedId.includes('zod')) {
              return 'validation';
            }
            // DOMPurify (أمان HTML)
            if (normalizedId.includes('dompurify') || normalizedId.includes('purify')) {
              return 'security';
            }
          }
        }
      }
    },
    chunkSizeWarningLimit: 1000,
    sourcemap: false
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-router-dom']
  },
  server: {
    port: 3500,
    host: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },

});

