// vite.config.js
import { defineConfig } from 'vite';
import { resolve } from 'path';
import { existsSync, createReadStream, readdirSync, readFileSync } from 'fs';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { renderSiteFooter } from './scripts/render-site-footer.mjs';

// Helper: přidej vstup jen když existuje
function addIfExists(obj, key, filepath) {
  if (existsSync(filepath)) obj[key] = filepath;
  return obj;
}

// Helper: bezpečný název rollup input klíče
function safeInputKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Najde staticky generované microguide detail stránky:
// microguides/{slug}/index.html
function getMicroguideDetailInputs() {
  const inputs = {};
  const microguidesDir = resolve(__dirname, 'microguides');

  if (!existsSync(microguidesDir)) {
    return inputs;
  }

  let entries = [];

  try {
    entries = readdirSync(microguidesDir, { withFileTypes: true });
  } catch {
    return inputs;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const slug = entry.name;
    const htmlPath = resolve(microguidesDir, slug, 'index.html');

    if (!existsSync(htmlPath)) continue;

    const key = safeInputKey(`microguides-${slug}`);

    if (key) {
      inputs[key] = htmlPath;
    }
  }

  return inputs;
}



// Přidá staticky vygenerované blog detail stránky: /blog/<slug>/index.html
function addGeneratedBlogDetails(inputs) {
  const blogRoot = resolve(__dirname, 'blog');

  if (!existsSync(blogRoot)) return inputs;

  for (const entry of readdirSync(blogRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;

    const inputPath = resolve(blogRoot, entry.name, 'index.html');
    addIfExists(inputs, `blog-${entry.name}`, inputPath);
  }

  return inputs;
}

// Přidá staticky vygenerované detailní stránky recenzí:
// /reviews/{slug}/index.html
function addGeneratedReviewDetails(inputs) {
  const reviewsRoot = resolve(__dirname, 'reviews');

  if (!existsSync(reviewsRoot)) return inputs;

  for (const entry of readdirSync(reviewsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;

    const inputPath = resolve(reviewsRoot, entry.name, 'index.html');
    const key = safeInputKey(`reviews-${entry.name}`);

    if (key) {
      addIfExists(inputs, key, inputPath);
    }
  }

  return inputs;
}

// Dev-only middleware: přesměruj staré cesty bez /src/
function devRedirectPlugin() {
  return {
    name: 'ajsee-dev-redirect-src-modules',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/main.js') {
          res.statusCode = 302;
          res.setHeader('Location', '/src/main.js');
          return res.end();
        }

        if (req.url === '/homepage-blog.js') {
          res.statusCode = 302;
          res.setHeader('Location', '/src/homepage-blog.js');
          return res.end();
        }

        next();
      });
    }
  };
}

// V devu obslouží /locales/* ze src/locales/*
function devLocalesAlias() {
  return {
    name: 'ajsee-dev-locales-alias',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/locales/')) return next();

        const filePath = resolve(
          __dirname,
          'src',
          req.url.replace(/^\/locales\//, 'locales/')
        );

        if (existsSync(filePath)) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          createReadStream(filePath).pipe(res);
          return;
        }

        next();
      });
    }
  };
}

/**
 * DEV HTML rewrite:
 * - pokud jsou ve stránkách natvrdo /assets/*.js (build výstup),
 *   v DEV to přepíšeme na /src/*.js, aby Vite HMR a modulový graf fungoval.
 * - CSS linky z /assets/ v DEV zahodíme (Vite si je injektuje sám).
 */
function devHtmlRewriteAssetsPlugin() {
  return {
    name: 'ajsee-dev-rewrite-assets-to-src',
    apply: 'serve',
    transformIndexHtml(html) {
      const mappings = [
        {
          re: /<script[^>]+src="\/assets\/main-[^"]+\.js"[^>]*><\/script>/g,
          replace: '<script type="module" src="/src/main.js"></script>'
        },
        {
          re: /<script[^>]+src="\/assets\/events-home-[^"]+\.js"[^>]*><\/script>/g,
          replace: '<script type="module" src="/src/events-home.js"></script>'
        },
        {
          re: /<script[^>]+src="\/assets\/modulepreload-polyfill-[^"]+\.js"[^>]*><\/script>/g,
          replace: ''
        },
        {
          re: /<link[^>]+rel="stylesheet"[^>]+href="\/assets\/[^"]+\.css"[^>]*>/g,
          replace: ''
        }
      ];

      let out = html;

      for (const { re, replace } of mappings) {
        out = out.replace(re, replace);
      }

      return out;
    }
  };
}

// The mobile menu ends with the same profiles as the footer, from one source.
function addMenuSocialLinks(html) {
  const footer = readFileSync(resolve(__dirname, 'templates/site-footer.html'), 'utf8');
  const links = footer.match(/<ul class="footer-social">([\s\S]*?)<\/ul>/)?.[1].match(/<a [\s\S]*?<\/a>/g);
  if (!links?.length) throw new Error('Missing social links in the footer template');
  const block = '<div class="nav-social">' + links.join('').replaceAll('footer-social-icon', 'nav-social-icon') + '</div>';
  return html.replace(/(<nav class="main-nav"[\s\S]*?)(\s*<\/nav>)/, (match, menu, end) =>
    menu.includes('class="nav-social"') ? match : menu + '\n' + block + end);
}

function siteNavigationPlugin() {
  return {
    name: 'ajsee-site-navigation',
    transformIndexHtml(html) {
      const page = html.replace(/<!-- site-menu(?::([\w-]+))? -->/g, (_, currentKey) => {
        const menu = readFileSync(resolve(__dirname, 'templates/site-menu.html'), 'utf8').trimEnd();
        return currentKey
          ? menu.replace('data-i18n-key="' + currentKey + '"', '$& aria-current="page"')
          : menu;
      });
      return renderSiteFooter(addMenuSocialLinks(page));
    },
  };
}

// A separate Rollup input keeps the async entry out of Vite's combined HTML entry.
function earlyConsentGraphGuard() {
  return {
    name: 'ajsee-early-consent-graph',
    apply: 'build',
    generateBundle(_, bundle) {
      const entry = Object.values(bundle).find(item =>
        item.type === 'chunk' && item.isEntry && item.name === 'cookie-early');
      if (!entry) this.error('Missing independent consent entry');
      const visited = new Set();
      const allowed = /(?:\/src\/(?:cookie-early|partner-outbound|utils\/(?:cookie-banner|consent|analytics-config))\.js|\/shared\/amazing-places\.js)$/;
      let bytes = 0;
      const visit = name => {
        if (visited.has(name)) return;
        visited.add(name);
        const chunk = bundle[name];
        if (!chunk || chunk.type !== 'chunk') this.error('Invalid consent dependency: ' + name);
        bytes += Buffer.byteLength(chunk.code);
        for (const id of Object.keys(chunk.modules)) {
          if (!allowed.test(id.replace(/\\/g, '/'))) this.error('Unexpected module in early consent graph: ' + id);
        }
        if (chunk.dynamicImports.length) this.error('Unexpected dynamic dependency in early consent graph: ' + name);
        chunk.imports.forEach(visit);
      };
      visit(entry.fileName);
      if (bytes > 45 * 1024) this.error('Early consent graph exceeds 45 KiB: ' + bytes);
      console.log('[early-consent] ' + visited.size + ' JS files, ' + bytes + ' uncompressed bytes');
    }
  };
}

// Prevent a future eager import from silently undoing calendar code splitting.
function lazyDatePopoverGraphGuard() {
  return {
    name: 'ajsee-lazy-date-popover-graph',
    apply: 'build',
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter(item => item.type === 'chunk');
      const engine = chunks.filter(chunk => Object.keys(chunk.modules).some(id =>
        id.replace(/\\/g, '/').endsWith('/src/utils/ajsee-date-popover.js')));
      if (engine.length !== 1 || !engine[0].isDynamicEntry)
        this.error('Calendar engine must have exactly one dynamic entry');
      for (const name of ['main', 'events']) {
        const entry = chunks.find(chunk => chunk.isEntry && chunk.name === name);
        if (!entry) this.error('Missing page entry: ' + name);
        const seen = new Set();
        const visit = file => {
          if (seen.has(file)) return;
          seen.add(file);
          const chunk = bundle[file];
          if (!chunk || chunk.type !== 'chunk') this.error('Missing page dependency: ' + file);
          chunk.imports.forEach(visit);
        };
        visit(entry.fileName);
        if (seen.has(engine[0].fileName))
          this.error('Calendar engine is eagerly imported by ' + name);
        const bytes = [...seen].reduce((sum, file) => sum + Buffer.byteLength(bundle[file].code), 0);
        console.log('[lazy-date-popover] ' + name + ': ' + seen.size + ' initial JS chunks, ' + bytes + ' uncompressed bytes; engine excluded');
      }
      console.log('[lazy-date-popover] dynamic engine chunk: ' + Buffer.byteLength(engine[0].code) + ' uncompressed bytes');
    }
  };
}

export default defineConfig({
  appType: 'mpa',

  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@styles': resolve(__dirname, 'src/styles'),
    },
  },

  build: {
    rollupOptions: {
      input: (() => {
        const inputs = {
          main: resolve(__dirname, 'index.html'),
          about: resolve(__dirname, 'about.html'),
          events: resolve(__dirname, 'events.html'),
          'cookie-early': resolve(__dirname, 'src/cookie-early.js'),
          partners: resolve(__dirname, 'partners.html'),
          accommodation: resolve(__dirname, 'accommodation.html'),
          thankyou: resolve(__dirname, 'thank-you.html'),
          blog: resolve(__dirname, 'blog.html'),
          'blog-detail': resolve(__dirname, 'blog-detail.html'),
          faq: resolve(__dirname, 'faq.html'),
          sitemap: resolve(__dirname, 'sitemap/index.html'),
          'privacy-policy': resolve(__dirname, 'privacy-policy.html'),
          'cookies-policy': resolve(__dirname, 'cookies-policy.html'),
          microguides: resolve(__dirname, 'microguides/index.html'),
          'londynske-muzikaly': resolve(__dirname, 'londynske-muzikaly/index.html'),
          'londynske-muzikaly-soutez-instagram': resolve(__dirname, 'londynske-muzikaly/soutez-instagram/index.html'),
          'colosseum-contest': resolve(__dirname, 'souteze/filmovy-orchestr-praha/index.html'),
          ...getMicroguideDetailInputs(),
        };

        addIfExists(inputs, 'coming-soon', resolve(__dirname, 'coming-soon/index.html'));
        addIfExists(inputs, 'coming-soon-thanks', resolve(__dirname, 'coming-soon/thanks.html'));

        addGeneratedBlogDetails(inputs);
        addGeneratedReviewDetails(inputs);

        // Detail entry bundles shared consent, navigation and responsive styles.
        addIfExists(inputs, 'event-detail-preview', resolve(__dirname, 'templates/event-detail-preview.html'));



        return inputs;
      })(),
    },
  },

  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/.netlify/functions': {
        target: 'http://localhost:8888',
        changeOrigin: true,
        secure: false,
        ws: true,
      },
      '/api': {
        target: 'http://localhost:8888',
        changeOrigin: true,
        secure: false,
        ws: true,
      },
    },
  },

  plugins: [
    siteNavigationPlugin(),
    earlyConsentGraphGuard(),
    lazyDatePopoverGraphGuard(),
    devRedirectPlugin(),
    devLocalesAlias(),
    devHtmlRewriteAssetsPlugin(),

    viteStaticCopy({
      targets: [
        { src: 'src/locales/**/*', dest: 'locales' },
        { src: 'content/microguides/**/*', dest: 'content/microguides' },
      ],
    }),
  ],
});
