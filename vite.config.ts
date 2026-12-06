import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    include: ['jszip', '@tiptap/pm/state', '@tiptap/pm/view'],
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|react-router|scheduler|@react-oauth)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-tiptap',
              test: /node_modules[\\/](@tiptap|prosemirror-|orderedmap|rope-sequence|w3c-keyname)[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-bpmn',
              test: /node_modules[\\/](bpmn-js|diagram-js|moddle|ids|min-dash|tiny-svg)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-pdf',
              test: /node_modules[\\/](jspdf|pdf-lib|@pdf-lib|html2canvas|canvg|pako|fflate)[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 3000,
    host: true,
    watch: {
      usePolling: true,
      interval: 500,
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        secure: false,
      }
    }
  }
})
