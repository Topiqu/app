import { fileURLToPath } from 'node:url'

import { IMAGE_HOSTS } from './shared/utils/imageHosts'
import { LOCALIZED_SEGMENTS } from './shared/utils/routes'
import { linkNitroSelfReferences } from './scripts/linkNitroSelfReferences'
import { AI_GROUNDING_TOKENS, ANSWER_ENGINE_BOTS } from './shared/utils/crawlers'
import { MULTIPART_BODY_MAX_BYTES, REQUEST_BODY_MAX_BYTES } from './shared/utils/requestLimits'

const APP_ENV = process.env.APP_ENV || process.env.VERCEL_ENV || process.env.NODE_ENV || 'development'
const IS_PROD = APP_ENV === 'production'
const IS_BROWSER_TEST = Boolean(process.env.TEST_DATABASE_URL)
const IS_UNIT_TEST = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST)
const USE_PRODUCTION_SECURITY = IS_PROD && !IS_BROWSER_TEST
const SITE_URL = (() => {
  try {
    return new URL(process.env.NUXT_PUBLIC_SITE_URL || 'https://topiqu.com').origin
  } catch {
    return 'https://topiqu.com'
  }
})()

const CONSENT_DEFAULT = {
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
  analytics_storage: 'denied',
  functionality_storage: 'granted',
  security_storage: 'granted',
  wait_for_update: 500,
} as const

// Signed-in surfaces. `@nuxtjs/robots` emits each one again under every locale prefix, so they
// are listed bare. Crawl budget, not access — auth middleware already turns these away.
const PRIVATE_PATHS = [
  '/api/',
  '/admin',
  '/settings',
  '/master',
  '/drafts',
  '/uzivatel',
  '/user',
  '/autorizace',
  '/auth',
  '/oauth-start',
]

/** Headroom for crawler bursts on the public read surfaces, over the global 70 / 10 s. */
const CRAWL_LIMIT = { tokensPerInterval: 300, interval: 10 * 1000 }

// Derived from the route segments, so a new locale or a renamed route cannot fall back to 70 / 10 s.
const CRAWL_ROUTES = Object.fromEntries(
  Object.entries(LOCALIZED_SEGMENTS).flatMap(([kind, segments]) =>
    Object.entries(segments).flatMap(([language, segment]) => [
      [`/${language}`, { security: { rateLimiter: CRAWL_LIMIT } }],
      [
        `/${language}/${segment}/**`,
        { security: { rateLimiter: CRAWL_LIMIT, ...(kind === 'article' ? { xssValidator: false as const } : {}) } },
      ],
    ]),
  ),
)

export default defineNuxtConfig({
  hooks: {
    // Ahead of Nuxt's own handler, which `nitro.errorHandler` would replace instead of precede.
    'nitro:config': (config) => {
      config.errorHandler = [
        fileURLToPath(new URL('./server/error.ts', import.meta.url)).replace(/\\/g, '/'),
        config.errorHandler ?? [],
      ].flat()
    },
    'build:manifest': (manifest) => {
      // Keep rendered-module preloads and NuxtLink navigation prefetching, but do not
      // download every async dialog and its dependencies through blanket SSR hints.
      for (const entry of Object.values(manifest)) entry.prefetch = false
    },
  },
  compatibilityDate: '2026-05-21',

  devtools: { enabled: !IS_BROWSER_TEST },
  ui: {
    experimental: { componentDetection: true },
  },
  features: { inlineStyles: true },
  experimental: {
    defaults: {
      nuxtLink: { prefetchOn: { visibility: false, interaction: true } },
    },
    typedPages: true,
  },
  build: {
    transpile: ['html-encoding-sniffer', '@exodus/bytes'],
  },
  runtimeConfig: {
    public: {
      appVersion: '1.0.0',
      appEnv: APP_ENV,
      browserTest: IS_BROWSER_TEST,
      cdnUrl: process.env.CDN_URL || 'https://cdn.topiqu.com',
      baseDomain: process.env.BASE_DOMAIN || 'topiqu.com',
      baseUrl: SITE_URL,
      turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
      sentry: {
        dsn: process.env.NUXT_PUBLIC_SENTRY_DSN || '',
        environment: APP_ENV,
      },
    },
    turnstile: { secretKey: process.env.TURNSTILE_SECRET_KEY || '' },
    openAi: { apiKey: process.env.OPENAI_API_KEY },
    anthropic: { apiKey: process.env.ANTHROPIC_API_KEY || '' },
    websiteImport: { dailyBudgetUsd: process.env.WEBSITE_IMPORT_DAILY_BUDGET_USD || '100' },
    xai: { apiKey: process.env.XAI_API_KEY || '' },
    googleGenerativeAi: { apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY || '' },
    metaModel: { apiKey: process.env.META_MODEL_API_KEY || process.env.MODEL_API_KEY || '' },
    mistral: { apiKey: process.env.MISTRAL_API_KEY || '' },
    auth: { secret: process.env.AUTH_SECRET },
    email: {
      from: process.env.EMAIL_FROM || `"TOPIQU BLOG" <${process.env.NUXT_MAIL_USER}>`,
    },
    awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
    awsRegion: process.env.AWS_REGION || 'eu-central-1',
    awsS3BucketName: process.env.AWS_S3_BUCKET_NAME || '',
  },

  nitro: {
    hooks: {
      'build:before': (nitro) => {
        const ogFetch = nitro.options.alias?.['#og-image/bindings/fetch']
        if (
          typeof ogFetch === 'string' &&
          /\/nuxt-og-image\/dist\/runtime\/server\/og-image\/bindings\/fetch\/node(?:\.js)?$/.test(
            ogFetch.replace(/\\/g, '/'),
          )
        ) {
          // Retain the installed DNS-pinned transport; the adapter only bounds response bytes.
          nitro.options.alias['#topiqu-og-fetch-upstream'] = ogFetch
          nitro.options.alias['#og-image/bindings/fetch'] = fileURLToPath(
            new URL('./server/runtime/ogFetch.ts', import.meta.url),
          )
        }
        // Keep Nuxt Image's generated storage/security config, adapting only its Nitro 2 bridge.
        // Image registers an extensionless path; Nitro resolves the .js file later during bundling.
        for (const handler of nitro.options.handlers)
          if (
            /\/@nuxt\/image\/dist\/runtime\/server\/routes\/_ipx\.legacy(?:\.js)?$/.test(
              handler.handler.replace(/\\/g, '/'),
            )
          )
            // Forward slashes: Nitro writes this into a generated import, where Windows backslashes vanish.
            handler.handler = fileURLToPath(new URL('./server/runtime/ipx.ts', import.meta.url)).replace(/\\/g, '/')
      },
      'rollup:before': (nitro, config) => {
        if (nitro.options.preset !== 'bun') return
        // Nitro 2's Bun entry has no signal cleanup. Keep development/prerender entries intact.
        const entry = fileURLToPath(new URL('./server/runtime/bun.ts', import.meta.url))
        nitro.options.entry = entry
        config.input = entry
      },
      compiled: (nitro) => linkNitroSelfReferences(nitro.options.output.serverDir),
    },
    // Serve compressed assets at the origin without expensive build-time Brotli work.
    compressPublicAssets: { gzip: true, brotli: false },
    experimental: {
      tasks: true,
      asyncContext: true,
    },
    scheduledTasks:
      IS_PROD && !IS_BROWSER_TEST
        ? {
            '* * * * *': [
              'webhook-deliver',
              'website-import',
              'external-publication-import',
              'domain-cleanup',
              'api-generations',
              'article-batches',
            ],
            '*/15 * * * *': ['generate-article'],
            '*/30 * * * *': ['sentiment-analysis'],
            '0 * * * *': ['community-insights'],
            '0 2 * * *': ['search-console-sync'],
            '30 2 * * *': ['search-console-autopilot'],
            '*/5 * * * *': [
              'translate-pending',
              'knowledge-index',
              'shopify-publish',
              'shopify-catalog',
              'content-actions',
            ],
            '0 4 * * *': ['gam-sync'],
            '15 4 * * *': ['grant-annual-article-credits', 'agency-sync'],
            '30 4 * * *': ['media-gc'],
            '45 * * * *': ['knowledge-refresh'],
            '20 * * * *': ['shopify-billing'],
            '0 5 * * *': ['ai-visibility-monitor'],
            '30 5 * * *': ['keyword-rank'],
            '35 * * * *': ['keyword-plan-refill'],
            '0 6 * * *': ['backlink-discovery'],
            '30 6 * * *': ['backlink-check'],
            '*/10 * * * *': ['publish-check', 'trial-expiry'],
            '10 * * * *': ['domain-reverification', 'account-deletion'],
          }
        : undefined,
    preset: 'bun',
    imports: {
      // The regex parser misses runtime values inside TypeScript assertions.
      parser: 'oxc',
      dirs: ['server/utils', 'types', 'shared'],
    },
    externals: {
      inline: [
        // Match Windows paths too: https://github.com/nuxt/nuxt/issues/36467
        /[\\/]node_modules[\\/]nuxt[\\/]dist[\\/]/,
        'html-encoding-sniffer',
        '@exodus/bytes',
        'uncrypto',
        '@upstash/redis',
        'vue',
        '@vue/server-renderer',
        'unhead',
      ],
    },
    serverAssets: [
      { baseName: 'emails:locales', dir: '../emails/locales' },
      { baseName: 'emails:templates', dir: '../emails/templates' },
      { baseName: 'i18n:locales', dir: '../i18n/locales' },
    ],
  },

  imports: {
    dirs: ['utils', 'server/shared/consts', '~~/types', '~~/shared'],
  },
  vite: {
    // Client only: Nitro re-bundles the SSR output, and Oxc's mangled names there collided with an
    // import binding ("The symbol has already been declared"), failing the production build.
    $client: {
      optimizeDeps: {
        // Nuxt must transform this component's virtual #components import before Vite loads it.
        entries: ['!**/node_modules/@nuxtjs/i18n/dist/runtime/components/NuxtLinkLocale.js'],
      },
      build: {
        rolldownOptions: {
          output: {
            minify: IS_PROD ? { compress: { dropConsole: true, dropDebugger: true } } : undefined,
          },
        },
      },
    },
    optimizeDeps: {
      include: ['chart.js', 'fast-deep-equal', 'vue-chartjs'],
    },
  },

  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@nuxtjs/i18n',
    '@nuxt/image',
    '@nuxtjs/seo',
    '@pinia/nuxt',
    '@pinia/colada-nuxt',
    '@vueuse/nuxt',
    '@vite-pwa/nuxt',
    'pinia-plugin-persistedstate/nuxt',
    'nuxt-security',
    'nuxt-qrcode',
    'nuxt-gtag',
    '@sentry/nuxt/module',
  ],

  gtag: {
    initMode: 'manual',
    config: { cookie_domain: 'none', allow_google_signals: false, allow_ad_personalization_signals: false },
    initCommands: [['consent', 'default', { ...CONSENT_DEFAULT }]],
  },

  sentry: {
    // SDK 11 bundles the server initializer into Nitro; a second runtime preload initializes twice.
    telemetry: false,
    sentryUrl: process.env.SENTRY_URL,
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
  },

  sitemap: {
    // Route discovery only finds the app-shell pages, which is exactly what no blog should list.
    excludeAppSources: true,
    // The source emits locale prefixes and alternates itself, from the PUBLISHED translations.
    autoI18n: false,
    sources: ['/api/__sitemap__/urls'],
    cacheMaxAgeSeconds: 600,
  },

  // Naming the answer engines makes the stance reviewable and applies the private-path list; the
  // wildcard group already allows them. Training crawlers inherit `*` — that is a product call.
  robots: {
    disallow: PRIVATE_PATHS,
    groups: [
      { userAgent: [...ANSWER_ENGINE_BOTS], allow: ['/'], disallow: PRIVATE_PATHS },
      { userAgent: [...AI_GROUNDING_TOKENS], allow: ['/'] },
    ],
  },

  // Bun can emit mappings that make source-map's WASM consumer trap while Nuxt is
  // enhancing a development error. Keep deploy-time maps for Sentry, but do not run
  // the fragile mapping pass in the local dev error renderer.
  sourcemap: {
    client: IS_PROD ? 'hidden' : false,
    server: IS_PROD,
  },
  ogImage: {
    enabled: IS_PROD,
    debug: process.env.NODE_ENV === 'development',
    runtimeCacheStorage: true,
  },
  image: {
    screens: { xs: 320, phone: 480 },
    quality: 82,
    format: ['avif', 'webp', 'png'],
    domains: [...IMAGE_HOSTS],
    ipx: {
      // CDN article keys are timestamped/unique, so transformed variants are immutable too.
      http: { maxAge: 31_536_000, ignoreCacheControl: true },
      // Local public assets keep a shorter TTL because their URL is not content-hashed.
      fs: { maxAge: 86_400 },
    },
  },

  typescript: {
    tsConfig: {
      include: ['../types/**/*.d.ts', '../server/tasks/**/*.ts'],
      compilerOptions: {
        types: ['@types/google-publisher-tag'],
      },
    },
  },

  eslint: { config: { typescript: true } },

  css: ['~/assets/styles/main.css'],

  icon: {
    provider: 'none',
    clientBundle: {
      icons: [
        'mdi:account-edit-outline',
        'mdi:alpha-x',
        'mdi:arrow-down',
        'mdi:arrow-up',
        'mdi:check-all',
        'mdi:calendar-month-outline',
        'mdi:database-search-outline',
        'mdi:clipboard-check-outline',
        'mdi:chevron-down',
        'mdi:chevron-double-left',
        'mdi:chevron-double-right',
        'mdi:chevron-left',
        'mdi:chevron-right',
        'mdi:chevron-up',
        'mdi:dots-horizontal',
        'mdi:file-document-multiple-outline',
        'mdi:file-outline',
        'mdi:folder-open-outline',
        'mdi:folder-outline',
        'mdi:format-align-center',
        'mdi:format-align-justify',
        'mdi:format-align-left',
        'mdi:format-align-right',
        'mdi:lightbulb-outline',
        'mdi:lightning-bolt-outline',
        'mdi:linkedin',
        'mdi:link-variant',
        'mdi:content-copy',
        'mdi:layers-triple-outline',
        'mdi:monitor',
        'mdi:open-in-new',
        'mdi:page-layout-sidebar-left',
        'mdi:package-variant',
        'mdi:package-variant-closed',
        'mdi:pound',
        'mdi:rocket-launch',
        'mdi:robot-outline',
        'mdi:pencil-outline',
        'mdi:share-variant-outline',
        'mdi:twitter',
        'mdi:upload',
        'mdi:weather-night',
        'mdi:weather-sunny',
      ],
      scan: true,
    },
  },

  colorMode: {
    classSuffix: '',
    preference: 'system',
    fallback: 'light',
    storageKey: 'topiqu-color-mode',
    storage: 'cookie',
    cookieAttrs: { path: '/', sameSite: 'lax', secure: USE_PRODUCTION_SECURITY, maxAge: 31_536_000 },
  },

  qrcode: {
    options: {
      variant: 'pixelated',
      radius: 1,
      blackColor: 'currentColor',
      whiteColor: 'transparent',
    },
  },

  security: {
    requestSizeLimiter: {
      // This middleware rejects >= its threshold; the native byte caps are inclusive.
      maxRequestSizeInBytes: REQUEST_BODY_MAX_BYTES + 1,
      maxUploadFileRequestInBytes: MULTIPART_BODY_MAX_BYTES + 1,
    },
    // Vite 8 uses the Oxc minifier above; the module still injects esbuild.drop.
    removeLoggers: false,
    // Sentry injects per-build debug IDs after Vite has named hashed chunks. SRI can therefore
    // bind SSR HTML to a different body served under the same chunk URL across deployments.
    sri: false,
    rateLimiter: {
      interval: 10 * 1000,
      tokensPerInterval: IS_BROWSER_TEST ? 10_000 : 300,
    },
    headers: {
      referrerPolicy: 'origin',
      xFrameOptions: false,
      strictTransportSecurity: USE_PRODUCTION_SECURITY ? { maxAge: 15_552_000, includeSubdomains: true } : false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: 'unsafe-none',
      contentSecurityPolicy: {
        'upgrade-insecure-requests': USE_PRODUCTION_SECURITY,
        'img-src': ["'self'", 'data:', 'blob:', 'https:', 'https://wsrv.nl'],
        'frame-src': [
          "'self'",
          'https://www.youtube.com',
          'https://www.youtube-nocookie.com',
          'https://googleads.g.doubleclick.net',
          'https://securepubads.g.doubleclick.net',
          'https://tpc.googlesyndication.com',
          'https://*.safeframe.googlesyndication.com',
          'https://www.google.com',
          'https://fundingchoicesmessages.google.com',
          'https://pagead2.googlesyndication.com',
          'https://ep2.adtrafficquality.google',
          'https://challenges.cloudflare.com',
        ],
        'connect-src': [
          "'self'",
          'https:',
          'https://www.googletagmanager.com',
          'https://www.google-analytics.com',
          'https://api.giphy.com',
          'https://wsrv.nl',
        ],
        'frame-ancestors': ["'self'", 'https://www.youtube.com', 'https://www.youtube-nocookie.com'],
        'script-src': [
          "'self'",
          "'unsafe-inline'",
          'blob:',
          'data:',
          'https://www.youtube.com',
          'https://www.youtube-nocookie.com',
          'https://www.googletagmanager.com',
          'https://www.google-analytics.com',
          'https://securepubads.g.doubleclick.net',
          'https://pagead2.googlesyndication.com',
          'https://tpc.googlesyndication.com',
          'https://adservice.google.com',
          'https://fundingchoicesmessages.google.com',
          'https://ep2.adtrafficquality.google',
          'https://challenges.cloudflare.com',
        ],
        // Nuxt Image uses this fixed handler to replay image failures that happen
        // before hydration. Permit only that exact inline attribute, not arbitrary
        // inline event handlers.
        'script-src-attr': ["'unsafe-hashes'", "'sha256-bwK6T5wZVTANitXbrTsel7kl/PyCjCd/Dq5Qoz3imjM='"],
      },
    },
    xssValidator: false,
  },
  routeRules: {
    '/api/**': { headers: { 'cache-control': 'no-store' } },
    // A service worker must revalidate on every navigation/deploy; caching this file can leave
    // clients controlled by an obsolete Workbox routing table for hours.
    '/sw.js': { headers: { 'cache-control': 'no-cache, no-store, must-revalidate' } },
    '/manifest.webmanifest': { headers: { 'content-type': 'application/manifest+json' } },
    '/sitemap.xml': { headers: { 'content-type': 'application/xml' }, security: { rateLimiter: CRAWL_LIMIT } },
    '/robots.txt': { security: { rateLimiter: CRAWL_LIMIT } },
    '/llms.txt': { security: { rateLimiter: CRAWL_LIMIT } },
    '/rss.xml': { security: { rateLimiter: CRAWL_LIMIT } },
    '/__og-image__/**': { security: { xssValidator: false, headers: false } },
    '/**/__og-image__/**': { security: { xssValidator: false, headers: false } },
    // A crawler works through a sitemap in bursts. At the global 70 requests / 10 s it starts
    // collecting 429s partway down the list, and the pages behind them silently never get indexed.
    ...CRAWL_ROUTES,
    '/md/**': { security: { rateLimiter: CRAWL_LIMIT } },
    '/indexnow.txt': { security: { rateLimiter: CRAWL_LIMIT } },
    // HTML widget frames set their own sandboxing CSP; the global policy would block the tenant's scripts.
    '/widgets/**': { security: { headers: false, xssValidator: false } },
    // Read by `public/embed/cards.js` from whichever site shows a copy of an article.
    '/embed/**': { security: { corsHandler: { origin: '*', methods: ['GET', 'POST', 'OPTIONS'] } } },
    '/api/onboarding/send-code': {
      security: { rateLimiter: { tokensPerInterval: 5, interval: 60 * 60 * 1000 } },
    },
    '/api/onboarding/verify-code': {
      security: { rateLimiter: { tokensPerInterval: 10, interval: 60 * 60 * 1000 } },
    },
    '/api/auth/sign-in/**': {
      security: { rateLimiter: { tokensPerInterval: IS_BROWSER_TEST ? 10_000 : 10, interval: 60 * 1000 } },
    },
    '/api/users/totp': {
      security: { rateLimiter: { tokensPerInterval: 10, interval: 60 * 1000 } },
    },
  },
  i18n: {
    baseUrl: SITE_URL,
    langDir: 'locales/',
    locales: [
      {
        code: 'en',
        language: 'en-US',
        name: 'EN',
        files: [
          'en/common.json',
          'en/series.json',
          'en/feedback.json',
          'en/seo.json',
          'en/articles.json',
          'en/emoji.json',
          'en/stats.json',
          'en/profile.json',
          'en/languages.json',
          'en/themes.json',
          'en/legal.json',
          'en/admin.json',
          'en/operations.json',
          'en/domainVerification.json',
          'en/visibility.json',
          'en/media.json',
          'en/knowledge.json',
          'en/backlinks.json',
          'en/widgets.json',
          'en/articleBatch.json',
          'en/agency.json',
          'master_en.json',
        ],
      },
      {
        code: 'cs',
        language: 'cs-CZ',
        name: 'CZ',
        files: [
          'cs/common.json',
          'cs/series.json',
          'cs/feedback.json',
          'cs/seo.json',
          'cs/articles.json',
          'cs/emoji.json',
          'cs/stats.json',
          'cs/profile.json',
          'cs/languages.json',
          'cs/themes.json',
          'cs/legal.json',
          'cs/admin.json',
          'cs/operations.json',
          'cs/domainVerification.json',
          'cs/visibility.json',
          'cs/media.json',
          'cs/knowledge.json',
          'cs/backlinks.json',
          'cs/widgets.json',
          'cs/articleBatch.json',
          'cs/agency.json',
          'master_cs.json',
        ],
      },
      {
        code: 'de',
        language: 'de-DE',
        name: 'DE',
        files: [
          'de/common.json',
          'de/series.json',
          'de/feedback.json',
          'de/seo.json',
          'de/articles.json',
          'de/emoji.json',
          'de/stats.json',
          'de/profile.json',
          'de/languages.json',
          'de/themes.json',
          'de/legal.json',
          'de/admin.json',
          'de/operations.json',
          'de/domainVerification.json',
          'de/visibility.json',
          'de/media.json',
          'de/knowledge.json',
          'de/backlinks.json',
          'de/widgets.json',
          'de/articleBatch.json',
          'de/agency.json',
          'master_de.json',
        ],
      },
      {
        code: 'fr',
        language: 'fr-FR',
        name: 'FR',
        files: [
          'fr/common.json',
          'fr/series.json',
          'fr/feedback.json',
          'fr/seo.json',
          'fr/articles.json',
          'fr/emoji.json',
          'fr/stats.json',
          'fr/profile.json',
          'fr/languages.json',
          'fr/themes.json',
          'fr/legal.json',
          'fr/admin.json',
          'fr/operations.json',
          'fr/domainVerification.json',
          'fr/visibility.json',
          'fr/media.json',
          'fr/knowledge.json',
          'fr/backlinks.json',
          'fr/widgets.json',
          'fr/articleBatch.json',
          'fr/agency.json',
          'master_fr.json',
        ],
      },
      // Content-only locales: reader-facing keys; the rest falls back (i18n.config.ts).
      { code: 'es', language: 'es-ES', name: 'ES', files: ['es/reader.json'] },
      { code: 'it', language: 'it-IT', name: 'IT', files: ['it/reader.json'] },
      { code: 'pl', language: 'pl-PL', name: 'PL', files: ['pl/reader.json'] },
      { code: 'sk', language: 'sk-SK', name: 'SK', files: ['sk/reader.json'] },
      { code: 'nl', language: 'nl-NL', name: 'NL', files: ['nl/reader.json'] },
      { code: 'pt', language: 'pt-PT', name: 'PT', files: ['pt/reader.json'] },
    ],
    vueI18n: './i18n.config.ts',
    defaultLocale: 'en',
    strategy: 'prefix',
    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: 'i18n_lang',
      cookieSecure: true,
      cookieCrossOrigin: true,
      redirectOn: 'root',
      alwaysRedirect: true,
      fallbackLocale: 'en',
    },
    compilation: {
      strictMessage: false,
      escapeHtml: false,
    },
    customRoutes: 'config',
    pages: {
      'clanky-slug': {
        cs: '/clanky/[slug]',
        en: '/articles/[slug]',
        de: '/artikel/[slug]',
        fr: '/articles/[slug]',
        es: '/articulos/[slug]',
        it: '/articoli/[slug]',
        pl: '/artykuly/[slug]',
        sk: '/clanky/[slug]',
        nl: '/artikelen/[slug]',
        pt: '/artigos/[slug]',
      },
      'autor-name': {
        cs: '/autor/[name]',
        en: '/author/[name]',
        de: '/autor/[name]',
        fr: '/auteur/[name]',
        es: '/autor/[name]',
        it: '/autore/[name]',
        pl: '/autor/[name]',
        sk: '/autor/[name]',
        nl: '/auteur/[name]',
        pt: '/autor/[name]',
      },
      uzivatel: {
        cs: '/uzivatel',
        en: '/user',
        de: '/benutzer',
        fr: '/utilisateur',
        es: '/user',
        it: '/user',
        pl: '/user',
        sk: '/user',
        nl: '/user',
        pt: '/user',
      },
      'stitky-slug': {
        cs: '/stitky/[slug]',
        en: '/tags/[slug]',
        de: '/schlagwoerter/[slug]',
        fr: '/etiquettes/[slug]',
        es: '/etiquetas/[slug]',
        it: '/etichette/[slug]',
        pl: '/tagi/[slug]',
        sk: '/stitky/[slug]',
        nl: '/tags/[slug]',
        pt: '/etiquetas/[slug]',
      },
      autorizace: {
        cs: '/autorizace',
        en: '/auth',
        de: '/anmeldung',
        fr: '/connexion',
        es: '/auth',
        it: '/auth',
        pl: '/auth',
        sk: '/auth',
        nl: '/auth',
        pt: '/auth',
      },
      'oauth-start': {
        cs: '/oauth-start',
        en: '/oauth-start',
        de: '/oauth-start',
        fr: '/oauth-start',
        es: '/oauth-start',
        it: '/oauth-start',
        pl: '/oauth-start',
        sk: '/oauth-start',
        nl: '/oauth-start',
        pt: '/oauth-start',
      },
      tos: {
        cs: '/obchodni-podminky',
        en: '/terms-of-service',
        de: '/nutzungsbedingungen',
        fr: '/conditions-utilisation',
        es: '/terms-of-service',
        it: '/terms-of-service',
        pl: '/terms-of-service',
        sk: '/terms-of-service',
        nl: '/terms-of-service',
        pt: '/terms-of-service',
      },
      privacy: {
        cs: '/ochrana-soukromi',
        en: '/privacy-policy',
        de: '/datenschutz',
        fr: '/confidentialite',
        es: '/privacy-policy',
        it: '/privacy-policy',
        pl: '/privacy-policy',
        sk: '/privacy-policy',
        nl: '/privacy-policy',
        pt: '/privacy-policy',
      },
    },
  },

  // Off: it bakes `public/favicon.ico` (with `sizes`) into every page's head, and browsers prefer
  // that over a tenant's custom favicon. `app.vue` owns the icon links per tenant.
  seo: { metaDataFiles: false },

  // Platform fallback; `server/plugins/siteConfig.ts` swaps in the tenant's own per request.
  // `defaultLocale` must agree with `i18n.defaultLocale` or the two disagree on `x-default`.
  site: {
    url: SITE_URL,
    name: 'Topiqu AI Blog',
    description: 'Moderní blogovací platforma poháněná AI',
    defaultLocale: 'en',
    indexable: true,
  },

  pwa: {
    disable: IS_UNIT_TEST,
    client: { registerPlugin: !IS_UNIT_TEST },
    registerType: 'autoUpdate',
    manifest: {
      name: 'Topiqu AI Blog',
      short_name: 'Topiqu',
      description: 'Moderní blogovací platforma poháněná AI',
      theme_color: '#2d5ebc',
      icons: [
        {
          src: '/icons/icon-192x192.png',
          sizes: '192x192',
          type: 'image/png',
        },
        {
          src: '/icons/icon-512x512.png',
          sizes: '512x512',
          type: 'image/png',
        },
      ],
    },
    workbox: {
      importScripts: ['/sw-cache-cleanup.js'],
      // This is an SSR application, not an app-shell build. `/` is intentionally absent from
      // precache, so Workbox must let navigations reach Nitro instead of binding them to `/`.
      navigateFallback: null,
      runtimeCaching: [],
    },
  },
})
