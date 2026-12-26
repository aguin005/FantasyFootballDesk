import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Vite puts the stylesheet in the head, where it holds back the first paint. At the
 * end of the body the outline in index.html shows without it. The app still waits
 * for it. Safari would start a module script without its styles, but no browser runs
 * an inline script before the stylesheet above it, and modules run after that one.
 */
const stylesheetLast = {
  name: 'stylesheet-last',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      const link = html.match(/ *<link rel="stylesheet"[^>]*>\n/)?.[0]
      if (!link) throw new Error('No stylesheet link in the built page to move')
      return html.replace(link, '').replace('  </body>', `${link}    <script>/* Waits for the styles. */</script>\n  </body>`)
    }
  }
}

// root is web/, so web/public/data/dashboard.json ends up at dist/data/dashboard.json.
// base './' keeps asset paths relative, which is what GitHub Pages needs when the
// site is served from https://<user>.github.io/<repo>/ instead of a domain root.
export default defineConfig({
  root: 'web',
  base: './',
  plugins: [react(), stylesheetLast],
  build: {
    outDir: '../dist',
    emptyOutDir: true
  }
})
