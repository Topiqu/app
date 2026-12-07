import { dirname, resolve } from 'node:path'
import { format, resolveConfig } from 'prettier'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const outputPath = resolve(import.meta.dir, '../openapi/v1.json')

const nullableString = { type: ['string', 'null'] }
const dateTime = { type: 'string', format: 'date-time' }

const tag = {
  type: 'object',
  required: ['id', 'name', 'slug'],
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    slug: { type: 'string' },
  },
}

const translation = {
  type: 'object',
  required: ['id', 'language', 'slug', 'title', 'excerpt', 'translatedAt'],
  properties: {
    id: { type: 'string' },
    language: { type: 'string', example: 'en' },
    slug: nullableString,
    title: nullableString,
    excerpt: nullableString,
    translatedAt: { oneOf: [dateTime, { type: 'null' }] },
  },
}

const articleProperties = {
  id: { type: 'string', example: 'cm123abc' },
  title: { type: 'string', example: 'How AI changes content operations' },
  slug: { type: 'string', example: 'how-ai-changes-content-operations' },
  excerpt: nullableString,
  imageUrl: { ...nullableString, format: 'uri' },
  aiInvolvement: { type: 'string', description: 'Level of AI involvement declared by the publisher.' },
  readingTime: { type: ['integer', 'null'], minimum: 0 },
  totalWords: { type: ['integer', 'null'], minimum: 0 },
  createdAt: dateTime,
  updatedAt: { ...dateTime, description: 'Moves on any change to the row, including view counts.' },
  contentUpdatedAt: {
    oneOf: [dateTime, { type: 'null' }],
    description: 'Last change to the published text readers see; null until the first one after publication.',
  },
  publishedAt: { oneOf: [dateTime, { type: 'null' }] },
  language: { type: 'string', example: 'cs' },
  tags: { type: 'array', items: tag },
  user: {
    type: 'object',
    required: ['id', 'username', 'avatarUrl'],
    properties: { id: { type: 'string' }, username: { type: 'string' }, avatarUrl: nullableString },
  },
  articleSeries: {
    oneOf: [
      {
        type: 'object',
        required: ['id', 'name', 'slug'],
        properties: { id: { type: 'string' }, name: { type: 'string' }, slug: { type: 'string' } },
      },
      { type: 'null' },
    ],
  },
  availableTranslations: { type: 'array', items: translation },
  url: { type: 'string', format: 'uri', description: 'Public address of the article (or translation) on the blog.' },
}

const eventTypes = [
  'article.published',
  'article.updated',
  'article.unpublished',
  'article.deleted',
  'article.scheduled',
  'article.held',
  'translation.published',
  'translation.updated',
  'translation.unpublished',
  'comment.created',
  'generation.succeeded',
  'generation.failed',
  'credits.low',
]
const eventSelectors = {
  type: 'array',
  minItems: 1,
  items: { type: 'string', example: 'article.*' },
  description: `Event types (${eventTypes.join(', ')}), whole families such as \`article.*\`, or \`*\` for everything, including events added later.`,
}
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }

// `apiKey` security schemes cannot carry scopes in OpenAPI, so operations state them in vendor extensions.
const apiKeyScopes = {
  READ: 'Published articles, tags and site details. Every key has it.',
  WRITE: 'Create and edit drafts; read drafts.',
  PUBLISH: 'Publish, unpublish and schedule articles.',
  GENERATE: 'Request AI-written articles and translations; uses article credits and the translation allowance.',
  WEBHOOKS: 'Create, list and delete webhooks, e.g. as REST hooks of Zapier, Make or n8n.',
  ANALYTICS: 'Read product clicks and AI visibility of the site.',
}
const publishScope = {
  scope: 'PUBLISH',
  when: 'The request sets `status` or `releaseAt` (creating a draft needs only WRITE).',
}

const errorResponses = {
  '400': { $ref: '#/components/responses/BadRequest' },
  '401': { $ref: '#/components/responses/Unauthorized' },
  '403': { $ref: '#/components/responses/Forbidden' },
  '429': { $ref: '#/components/responses/RateLimited' },
  '500': { $ref: '#/components/responses/ServerError' },
}

const idempotencyKey = (required: boolean) => ({
  name: 'Idempotency-Key',
  in: 'header',
  required,
  description:
    'A unique value per logical request. Completed responses replay for 24 hours with `Idempotent-Replayed: true`. Running or uncertain operations return 409 and retain their claim; do not retry them with a new key. Known client rejections, including 402, may be retried after correction or funding.',
  schema: { type: 'string', maxLength: 255 },
})

const writeErrors = {
  '404': { $ref: '#/components/responses/NotFound' },
  '409': { $ref: '#/components/responses/Conflict' },
  '422': { $ref: '#/components/responses/IdempotencyMismatch' },
}

const tagSlugs = {
  type: 'array',
  maxItems: 30,
  items: { type: 'string', maxLength: 64 },
  description: 'Slugs of existing tags of the site. The list replaces the article tags.',
}
const mediaRightsReview = {
  type: 'object',
  required: ['fingerprint', 'acknowledged'],
  properties: { fingerprint: { type: 'string' }, acknowledged: { const: true } },
  description:
    'Send it back after a 409 `MEDIA_RIGHTS_REVIEW_REQUIRED` to confirm the media rights the response listed (its `data.report.fingerprint`).',
}
const writableArticle = {
  title: { type: 'string', minLength: 1, maxLength: 255 },
  content: { type: 'string', maxLength: 500000, description: 'HTML. It is sanitized like editor content.' },
  excerpt: nullableString,
  slug: { type: 'string', maxLength: 100, description: 'Normalized; derived from the title when omitted.' },
  tags: tagSlugs,
  status: { type: 'string', enum: ['draft', 'published'], description: 'Needs the PUBLISH scope.' },
  releaseAt: {
    oneOf: [dateTime, { type: 'null' }],
    description: 'Schedules publication; needs the PUBLISH scope.',
  },
  allowedComments: { type: 'boolean' },
  coverMediaId: {
    ...nullableString,
    description: 'A media library image (see POST /media) as the cover; null removes the cover.',
  },
  mediaRightsReview,
  answer: {
    ...nullableString,
    maxLength: 600,
    description: 'Direct answer to the article question, shown above the body; null removes it.',
  },
  keyTakeaways: {
    type: 'array',
    maxItems: 20,
    items: { type: 'string', minLength: 1, maxLength: 1000 },
    description: 'Key takeaways shown with the article; an empty list removes them.',
  },
  faq: {
    oneOf: [
      {
        type: 'array',
        maxItems: 20,
        items: {
          type: 'object',
          required: ['question', 'answer'],
          properties: {
            question: { type: 'string', minLength: 1, maxLength: 500 },
            answer: { type: 'string', minLength: 1, maxLength: 2000 },
          },
        },
      },
      { type: 'null' },
    ],
    description: 'Questions and answers, published as a FAQ section with FAQPage data; null removes them.',
  },
  sources: {
    type: 'array',
    maxItems: 30,
    items: { type: 'string', format: 'uri', maxLength: 2048 },
    description: 'http(s) pages cited under the article; an empty list removes them.',
  },
}

const document = {
  openapi: '3.1.0',
  info: {
    title: 'Topiqu External API',
    version: '1.0.0',
    description:
      'API for reading published Topiqu articles and, with write scopes, creating, editing, publishing, translating and generating them. Each key has scopes (READ, WRITE, PUBLISH, GENERATE, WEBHOOKS, ANALYTICS) and acts for the member who created it, never with more rights than that member has. Requests are limited to 120 per minute per key. Changes are pushed by webhooks and kept for 90 days in the event feed (GET /events), so a consumer that missed webhooks catches up from its last event id. Clients must ignore unknown response fields and event types so v1 can evolve compatibly. AI agents can use the same operations as MCP tools at https://app.topiqu.com/api/v1/mcp (Streamable HTTP, the key as a bearer token); the tools offered follow the key’s scopes.',
    contact: { name: 'Topiqu support', url: 'https://topiqu.com' },
  },
  servers: [{ url: 'https://app.topiqu.com/api/v1', description: 'Production' }],
  tags: [
    { name: 'Articles', description: 'Article content belonging to the authenticated site.' },
    { name: 'Generations', description: 'Articles written by Topiqu on request. Each one uses article credits.' },
    { name: 'Translations', description: 'Article translations, read and requested.' },
    { name: 'Media', description: 'Images in the site media library.' },
    { name: 'Events', description: 'The change feed behind webhooks.' },
    { name: 'Webhooks', description: 'Endpoints that receive events.' },
    {
      name: 'Agents',
      description: 'What an AI agent needs to write for the site: its voice, its knowledge and its results.',
    },
  ],
  security: [{ ApiKeyAuth: [] }, { BearerAuth: [] }],
  'x-api-key-scopes': apiKeyScopes,
  paths: {
    '/context': {
      get: {
        operationId: 'getContext',
        'x-required-scopes': ['GENERATE'],
        summary: 'Get the brand context',
        description:
          'Needs the GENERATE scope. What Topiqu’s writer knows about the publisher before it writes: focus, audience, tone of voice and, when its pages have one, its voice: passages it published itself, copied verbatim, with the form of address, register and own words they show. Use the passages to match the manner, never to reuse their sentences.',
        tags: ['Agents'],
        responses: {
          '200': {
            description: 'The brand context.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ContextResponse' } } },
          },
          ...errorResponses,
        },
      },
    },
    '/knowledge': {
      get: {
        operationId: 'searchKnowledge',
        'x-required-scopes': ['GENERATE'],
        summary: 'Search the publisher’s knowledge',
        description:
          'Needs the GENERATE scope, and the member who created the key needs access to the Knowledge page: the passages include internal notes and files. The grounding Topiqu’s writer gets for a topic: passages of the publisher’s own pages and its products with current prices and availability, and the pages an article may link. At most 300 searches per site and hour.',
        tags: ['Agents'],
        parameters: [
          {
            name: 'query',
            in: 'query',
            required: true,
            schema: { type: 'string', minLength: 3, maxLength: 500 },
            description: 'The topic or question.',
          },
          {
            name: 'language',
            in: 'query',
            schema: { type: 'string' },
            description: 'Language of the article; it picks the product feed. The site language when omitted.',
          },
        ],
        responses: {
          '200': {
            description: 'What the publisher says about the topic.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/KnowledgeResponse' } } },
          },
          ...errorResponses,
        },
      },
    },
    '/results': {
      get: {
        operationId: 'getResults',
        'x-required-scopes': ['ANALYTICS'],
        summary: 'Get the results of the content',
        description:
          'Needs the ANALYTICS scope. Clicks from articles to products, by product (the first 20) and by article, and for each monitored question the latest answer of every AI assistant: whether it cites the site. `aiVisibility` is null on a plan without AI visibility monitoring.',
        tags: ['Agents'],
        parameters: [
          {
            name: 'days',
            in: 'query',
            schema: { type: 'integer', minimum: 1, maximum: 365, default: 30 },
            description: 'Period of the click counts.',
          },
        ],
        responses: {
          '200': {
            description: 'The results.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ResultsResponse' } } },
          },
          ...errorResponses,
        },
      },
    },
    '/articles': {
      get: {
        operationId: 'listArticles',
        'x-required-scopes': ['READ'],
        summary: 'List published articles',
        description: 'Returns published articles newest first. Multiple tag slugs use AND semantics.',
        tags: ['Articles'],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 } },
          {
            name: 'tag',
            in: 'query',
            description: 'Comma-separated tag slugs.',
            schema: { type: 'string' },
            example: 'ai,marketing',
          },
        ],
        responses: {
          '200': {
            description: 'A page of published articles.',
            headers: { 'X-API-Version': { schema: { type: 'string' }, description: 'Resolved major API version.' } },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ArticleListResponse' } } },
          },
          ...errorResponses,
        },
      },
      post: {
        operationId: 'createArticle',
        'x-required-scopes': ['WRITE'],
        'x-conditional-scopes': [publishScope],
        summary: 'Create an article',
        description:
          'Needs the WRITE scope; publishing or scheduling also PUBLISH. The article is authored by the member who created the key.',
        tags: ['Articles'],
        parameters: [idempotencyKey(false)],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ArticleCreate' } } },
        },
        responses: {
          '201': {
            description: 'The created article.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/OwnedArticleResponse' } } },
          },
          ...writeErrors,
          ...errorResponses,
        },
      },
    },
    '/articles/{id}': {
      get: {
        operationId: 'getArticle',
        'x-required-scopes': ['READ'],
        summary: 'Get an article',
        description:
          'Published articles for any key. A key with the WRITE scope also reads drafts and gets `status`, `editVersion` and `releaseAt`.',
        tags: ['Articles'],
        parameters: [
          idParam,
          {
            name: 'language',
            in: 'query',
            required: false,
            schema: { type: 'string', example: 'de' },
            description:
              'Read a translation: its text over the source article. Published translations for any key; a WRITE key also reads unpublished ones and gets `translationStatus`.',
          },
          {
            name: 'If-None-Match',
            in: 'header',
            required: false,
            schema: { type: 'string' },
            description: 'The `ETag` of a previous response; an unchanged article answers 304 without a body.',
          },
          {
            name: 'format',
            in: 'query',
            required: false,
            schema: { type: 'string', enum: ['stored', 'html', 'markdown', 'wordpress'], default: 'stored' },
            description:
              'Format of `content`. `stored`: the body as saved, with Topiqu block markup (polls, quizzes, calls to action and product cards keep their data in attributes). `html`: ready for any website: inline styles, polls and quizzes as their question with a link to answer on the blog, absolute links, current product prices. A product card carries `data-topiqu-*` markers; add `<script async src="https://<your blog>/embed/cards.js"></script>` to the page and each card shows today\'s price and turns into a plain link once the product is no longer sold. `markdown`: the same as Markdown. `wordpress`: what the Topiqu Sync plugin stores. All but `stored` include the summary, key takeaways, FAQ, sources and cover credit in the body.',
          },
        ],
        responses: {
          '200': {
            description: 'The published article.',
            headers: {
              'X-API-Version': { schema: { type: 'string' } },
              ETag: { schema: { type: 'string' }, description: 'Send it back as If-None-Match.' },
            },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ArticleResponse' } } },
          },
          '304': { description: 'Unchanged since the ETag sent in If-None-Match.' },
          '404': { $ref: '#/components/responses/NotFound' },
          ...errorResponses,
        },
      },
      patch: {
        operationId: 'updateArticle',
        'x-required-scopes': ['WRITE'],
        'x-conditional-scopes': [publishScope],
        summary: 'Update an article',
        description:
          'Needs the WRITE scope; changing `status` or `releaseAt`, or editing a published article, also PUBLISH. Send `expectedVersion` (the `editVersion` you read) to get a 409 instead of overwriting a newer edit; without it the update is last-write-wins.',
        tags: ['Articles'],
        parameters: [idParam, idempotencyKey(false)],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ArticleUpdate' } } },
        },
        responses: {
          '200': {
            description: 'The updated article.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/OwnedArticleResponse' } } },
          },
          ...writeErrors,
          ...errorResponses,
        },
      },
      delete: {
        operationId: 'deleteArticle',
        'x-required-scopes': ['WRITE'],
        'x-conditional-scopes': [{ scope: 'PUBLISH', when: 'The article is published.' }],
        summary: 'Delete an article',
        description:
          'Needs the WRITE scope; deleting a published article takes it off the site, so it also needs PUBLISH. Its translations go with it, and `article.deleted` follows for a published one.',
        tags: ['Articles'],
        parameters: [idParam],
        responses: {
          '204': { description: 'Deleted.' },
          '404': { $ref: '#/components/responses/NotFound' },
          ...errorResponses,
        },
      },
    },
    '/articles/{id}/translations': {
      get: {
        operationId: 'listTranslations',
        'x-required-scopes': ['READ'],
        summary: 'List translations of an article',
        description:
          'Published translations of a published article for any key. A WRITE key sees every translation of any article, with its `status`, so it can follow a request.',
        tags: ['Translations'],
        parameters: [idParam],
        responses: {
          '200': {
            description: 'The translations.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/TranslationListResponse' } } },
          },
          '404': { $ref: '#/components/responses/NotFound' },
          ...errorResponses,
        },
      },
      post: {
        operationId: 'requestTranslation',
        'x-required-scopes': ['GENERATE'],
        'x-conditional-scopes': [
          { scope: 'PUBLISH', when: 'The request sets `publish`, or replaces a published translation.' },
          { scope: 'WRITE', when: 'Someone else wrote the article, including the AI author.' },
        ],
        summary: 'Request an AI translation',
        description:
          'Needs the GENERATE scope, and WRITE too for an article someone else wrote (including the AI author). Queues the translation and returns at once. It draws on the plan translation allowance, and the language must be one of the plan languages. With `publish` the finished translation of a published article goes live and `translation.published` follows; otherwise it waits, ready for review. An existing translation needs `replace`.',
        tags: ['Translations'],
        parameters: [idParam, idempotencyKey(false)],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/TranslationRequest' } } },
        },
        responses: {
          '202': {
            description: 'The queued translation.',
            headers: { Location: { schema: { type: 'string' }, description: 'Where the translation is read.' } },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/TranslationRequestResponse' } } },
          },
          ...writeErrors,
          ...errorResponses,
        },
      },
    },
    '/media': {
      post: {
        operationId: 'uploadMedia',
        'x-required-scopes': ['WRITE'],
        summary: 'Upload an image',
        description:
          'Adds a PNG, JPEG, WebP or GIF image of at most 15 MB to the media library. It is decoded, moderated and normalized to WebP like editor uploads. Use the returned `id` as `coverMediaId`. An identical image already in the library answers 200 with `reused: true`.',
        tags: ['Media'],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: { file: { type: 'string', format: 'binary' } },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'The stored image.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/MediaResponse' } } },
          },
          '200': {
            description: 'The same image was already in the library.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/MediaResponse' } } },
          },
          '413': { description: 'The file is larger than the upload limit.' },
          ...errorResponses,
        },
      },
    },
    '/events': {
      get: {
        operationId: 'listEvents',
        'x-required-scopes': ['READ'],
        summary: 'Read the change feed',
        description:
          'Every change that webhooks announce, oldest first, kept for 90 days. Items are thin (identity, plus `changes` on article.updated); read the current state through the other endpoints. Store the page’s `next` and pass it as `after`, on start-up and periodically (for example hourly) as a safety net next to webhooks. Pass only a `next` the feed gave you, never an event id from a webhook. An event can arrive both by webhook and here, so dedupe on its `id`. Items appear a few seconds after the change, once every earlier write has committed, so a cursor never skips one. Every key reads published content, translations and comments; drafts being scheduled or held need WRITE, generations and `credits.low` need GENERATE.',
        tags: ['Events'],
        parameters: [
          {
            name: 'after',
            in: 'query',
            schema: { type: 'string', example: 'cur_MTIzNDU2Ljc4OQ' },
            description: 'The `next` of the last page you processed; omit it to start at the oldest kept event.',
          },
          {
            name: 'types',
            in: 'query',
            schema: { type: 'string', example: 'article.*,translation.published' },
            description:
              'Comma-separated event types or families. A family narrows to the types the key can read; a named type it cannot read answers 403.',
          },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: {
          '200': {
            description: 'A page of events.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/EventListResponse' } } },
          },
          '410': { $ref: '#/components/responses/CursorExpired' },
          ...errorResponses,
        },
      },
    },
    '/webhooks': {
      get: {
        operationId: 'listWebhooks',
        'x-required-scopes': ['WEBHOOKS'],
        summary: 'List webhooks',
        description: 'Needs the WEBHOOKS scope.',
        tags: ['Webhooks'],
        responses: {
          '200': {
            description: 'The site webhooks.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/WebhookListResponse' } } },
          },
          ...errorResponses,
        },
      },
      post: {
        operationId: 'createWebhook',
        'x-required-scopes': ['WEBHOOKS'],
        summary: 'Create a webhook',
        description:
          'Needs the WEBHOOKS scope and a paid plan. It is the subscribe call of a REST-hook integration. A site has at most 5 webhooks. The signing `secret` is returned only here, and not when an `Idempotency-Key` replay answers; rotate it in the dashboard if it was lost.',
        tags: ['Webhooks'],
        parameters: [idempotencyKey(false)],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/WebhookCreate' } } },
        },
        responses: {
          '201': {
            description: 'The webhook and its signing secret.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/WebhookCreatedResponse' } } },
          },
          '409': { $ref: '#/components/responses/Conflict' },
          ...errorResponses,
        },
      },
    },
    '/webhooks/{id}': {
      delete: {
        operationId: 'deleteWebhook',
        'x-required-scopes': ['WEBHOOKS'],
        summary: 'Delete a webhook',
        description: 'The unsubscribe call of a REST-hook integration. Undelivered requests are dropped.',
        tags: ['Webhooks'],
        parameters: [idParam],
        responses: {
          '204': { description: 'Deleted.' },
          '404': { $ref: '#/components/responses/NotFound' },
          ...errorResponses,
        },
      },
    },
    '/articles/generate': {
      post: {
        operationId: 'generateArticle',
        'x-required-scopes': ['GENERATE'],
        summary: 'Request an AI-written article',
        description:
          'Needs the GENERATE scope. Queues the article and returns at once; Topiqu researches and writes it as a draft, then sends the `generation.succeeded` or `generation.failed` webhook. Uses the article credits of one article at the site quality. At most 5 requests can be queued or running per site.',
        tags: ['Generations'],
        parameters: [idempotencyKey(true)],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/GenerationRequest' } } },
        },
        responses: {
          '202': {
            description: 'The queued request.',
            headers: { Location: { schema: { type: 'string' }, description: 'Status URL of the request.' } },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/GenerationResponse' } } },
          },
          '402': { $ref: '#/components/responses/InsufficientCredits' },
          ...writeErrors,
          ...errorResponses,
        },
      },
    },
    '/generations/{id}': {
      get: {
        operationId: 'getGeneration',
        'x-required-scopes': ['GENERATE'],
        summary: 'Get a generation request',
        description: 'Needs the GENERATE scope.',
        tags: ['Generations'],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'The request and, once written, its draft article ID.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/GenerationResponse' } } },
          },
          '404': { $ref: '#/components/responses/NotFound' },
          ...errorResponses,
        },
      },
    },
  },
  webhooks: Object.fromEntries(
    eventTypes.map((type) => [
      type,
      {
        post: {
          operationId: `webhook.${type}`,
          summary: type,
          description:
            'Sent with the headers Topiqu-Event (the type), Topiqu-Event-Id, Topiqu-Delivery and Topiqu-Signature `t=<unix>,v1=<hex>`, where v1 is the HMAC-SHA256 of `<t>.<raw body>` keyed with the endpoint secret. For a day after a secret rotation a second v1 signs with the previous secret; accept any match and reject old timestamps. Answer 2xx within 10 seconds. Failures are retried after 1, 5, 30, 120 and 720 minutes, and 20 failures in a row switch the endpoint off; re-enabling it sends what it missed.',
          requestBody: {
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Event' } } },
          },
          responses: { '200': { description: 'Received.' } },
        },
      },
    ]),
  ),
  components: {
    securitySchemes: {
      ApiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key',
        description:
          'API key created in Topiqu settings (Integrations). It is shown once; Topiqu stores only its SHA-256 hash.',
      },
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description: 'The same API key as `Authorization: Bearer sk_…`, for clients that can only send a bearer token.',
      },
    },
    schemas: {
      ArticleSummary: {
        type: 'object',
        required: Object.keys(articleProperties),
        properties: articleProperties,
      },
      Article: {
        allOf: [
          { $ref: '#/components/schemas/ArticleSummary' },
          {
            type: 'object',
            required: [
              'content',
              'imageCredit',
              'sources',
              'allowedComments',
              'answer',
              'keyTakeaways',
              'faq',
              'revision',
            ],
            properties: {
              content: { type: 'string', description: 'Article body in the requested `format`.' },
              answer: {
                ...nullableString,
                description: 'Direct answer to the article question, shown above the body.',
              },
              keyTakeaways: { type: 'array', items: { type: 'string' } },
              faq: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['question', 'answer'],
                  properties: { question: { type: 'string' }, answer: { type: 'string' } },
                },
              },
              revision: {
                type: 'string',
                description:
                  'Hash of everything in this response except `updatedAt`. Compare it to skip unchanged articles when syncing; it changes with the text, cover, tags, linked articles and product prices.',
              },
              imageCredit: { type: ['object', 'array', 'string', 'number', 'boolean', 'null'] },
              sources: { type: 'array', items: { type: 'string' } },
              allowedComments: { type: 'boolean' },
            },
          },
        ],
      },
      PaginationMeta: {
        type: 'object',
        required: ['total', 'page', 'limit', 'primaryLanguage', 'appliedFilters'],
        properties: {
          total: { type: 'integer', minimum: 0 },
          page: { type: 'integer', minimum: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100 },
          primaryLanguage: { type: 'string' },
          appliedFilters: {
            type: 'object',
            required: ['tags'],
            properties: { tags: { type: 'array', items: { type: 'string' } } },
          },
        },
      },
      ArticleListResponse: {
        type: 'object',
        required: ['data', 'meta'],
        properties: {
          data: { type: 'array', items: { $ref: '#/components/schemas/ArticleSummary' } },
          meta: { $ref: '#/components/schemas/PaginationMeta' },
        },
      },
      ArticleResponse: {
        type: 'object',
        required: ['data'],
        properties: { data: { $ref: '#/components/schemas/Article' } },
      },
      OwnedArticle: {
        allOf: [
          { $ref: '#/components/schemas/Article' },
          {
            type: 'object',
            required: ['status', 'editVersion', 'releaseAt'],
            properties: {
              status: { type: 'string', enum: ['draft', 'published', 'archived'] },
              editVersion: { type: 'integer', minimum: 0 },
              releaseAt: { oneOf: [dateTime, { type: 'null' }] },
              translationStatus: {
                type: 'string',
                description: 'With `language`: the status of that translation (PUBLISHED, READY, …).',
              },
            },
          },
        ],
      },
      OwnedArticleResponse: {
        type: 'object',
        required: ['data'],
        properties: { data: { $ref: '#/components/schemas/OwnedArticle' } },
      },
      ArticleCreate: {
        type: 'object',
        additionalProperties: false,
        required: ['title'],
        properties: {
          ...writableArticle,
          language: { type: 'string', description: 'Content language; the site language when omitted.' },
        },
      },
      ArticleUpdate: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: { ...writableArticle, expectedVersion: { type: 'integer', minimum: 0 } },
      },
      GenerationRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['topic'],
        properties: {
          topic: { type: 'string', minLength: 3, maxLength: 500, description: 'The subject to write about.' },
          instructions: {
            type: 'string',
            maxLength: 2000,
            description: 'Editorial preferences, e.g. audience or angle. They never override Topiqu quality rules.',
          },
        },
      },
      Generation: {
        type: 'object',
        required: ['id', 'topic', 'status', 'articleId', 'error', 'hold', 'createdAt', 'startedAt', 'finishedAt'],
        properties: {
          id: { type: 'string' },
          topic: { type: 'string' },
          status: { type: 'string', enum: ['queued', 'running', 'succeeded', 'failed'] },
          articleId: { ...nullableString, description: 'The draft article once the request succeeded.' },
          error: nullableString,
          hold: {
            oneOf: [
              {
                type: 'object',
                required: ['reasons', 'issues'],
                description:
                  'Why the editorial or media check held the draft. A succeeded request with a hold has a draft that needs a person before publishing.',
                properties: {
                  reasons: { type: 'array', items: { type: 'string', enum: ['review', 'research', 'media', 'cover'] } },
                  issues: {
                    type: 'array',
                    description: 'The blocking findings of the editorial check.',
                    items: {
                      type: 'object',
                      required: ['code', 'note'],
                      properties: { code: { type: 'string' }, note: { type: 'string' } },
                    },
                  },
                },
              },
              { type: 'null' },
            ],
          },
          createdAt: dateTime,
          startedAt: { oneOf: [dateTime, { type: 'null' }] },
          finishedAt: { oneOf: [dateTime, { type: 'null' }] },
        },
      },
      GenerationResponse: {
        type: 'object',
        required: ['data'],
        properties: { data: { $ref: '#/components/schemas/Generation' } },
      },
      ContextResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: [
              'name',
              'domain',
              'websiteUrl',
              'language',
              'focus',
              'audience',
              'keywords',
              'toneOfVoice',
              'voice',
            ],
            properties: {
              name: { type: 'string' },
              domain: nullableString,
              websiteUrl: nullableString,
              language: { type: 'string' },
              focus: nullableString,
              audience: nullableString,
              keywords: { type: 'array', items: { type: 'string' } },
              toneOfVoice: { ...nullableString, description: 'The tone the publisher described in its settings.' },
              voice: {
                oneOf: [
                  {
                    type: 'object',
                    required: ['samples', 'address', 'register', 'speaker', 'ownWords'],
                    properties: {
                      samples: {
                        type: 'array',
                        items: {
                          type: 'object',
                          required: ['text', 'source'],
                          properties: {
                            text: { type: 'string', description: 'Copied verbatim from the page.' },
                            source: { type: 'string', description: 'Title of the page.' },
                          },
                        },
                      },
                      address: { type: ['string', 'null'], enum: ['INFORMAL', 'FORMAL', null] },
                      register: { type: ['string', 'null'], enum: ['STANDARD', 'COLLOQUIAL', null] },
                      speaker: { type: ['string', 'null'], enum: ['WE', 'I', null] },
                      ownWords: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Coinages of the brand. Use each at most twice in an article.',
                      },
                    },
                  },
                  { type: 'null' },
                ],
                description: 'Null when the publisher’s pages have no recognisable voice of their own.',
              },
            },
          },
        },
      },
      KnowledgeResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['brief', 'links', 'sources'],
            properties: {
              brief: {
                ...nullableString,
                description: 'The passages and product data found; null when the site has no matching knowledge.',
              },
              links: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['url', 'title', 'product'],
                  properties: { url: { type: 'string' }, title: { type: 'string' }, product: { type: 'boolean' } },
                },
              },
              sources: { type: 'array', items: { type: 'string' }, description: 'Names of the entries used.' },
            },
          },
        },
      },
      ResultsResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['days', 'productClicks', 'aiVisibility'],
            properties: {
              days: { type: 'integer' },
              productClicks: {
                type: 'object',
                required: ['total', 'products', 'articles'],
                properties: {
                  total: { type: 'integer', minimum: 0 },
                  products: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: ['id', 'name', 'clicks'],
                      properties: { id: { type: 'string' }, name: { type: 'string' }, clicks: { type: 'integer' } },
                    },
                  },
                  articles: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: ['id', 'title', 'clicks'],
                      properties: { id: { type: 'string' }, title: { type: 'string' }, clicks: { type: 'integer' } },
                    },
                  },
                },
              },
              aiVisibility: {
                oneOf: [
                  {
                    type: 'object',
                    required: ['questions'],
                    properties: {
                      questions: {
                        type: 'array',
                        items: {
                          type: 'object',
                          required: ['id', 'question', 'language', 'source', 'articleId', 'checkedAt', 'answers'],
                          properties: {
                            id: { type: 'string' },
                            question: { type: 'string' },
                            language: { type: 'string' },
                            source: {
                              type: 'string',
                              enum: ['MANUAL', 'GENERATED', 'SEARCH_CONSOLE', 'ARTICLE', 'COMMENT', 'PRODUCT'],
                            },
                            articleId: { ...nullableString, description: 'The article written for the question.' },
                            checkedAt: { oneOf: [dateTime, { type: 'null' }] },
                            answers: {
                              type: 'array',
                              items: {
                                type: 'object',
                                required: ['assistant', 'checkedAt', 'cited', 'citedUrls', 'brandMentioned'],
                                properties: {
                                  assistant: {
                                    type: 'string',
                                    enum: ['OPENAI', 'ANTHROPIC', 'XAI', 'GOOGLE', 'META', 'MISTRAL'],
                                  },
                                  checkedAt: dateTime,
                                  cited: { type: 'boolean', description: 'The answer cites a page of the site.' },
                                  citedUrls: { type: 'array', items: { type: 'string' } },
                                  brandMentioned: { type: 'boolean' },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                  { type: 'null' },
                ],
              },
            },
          },
        },
      },
      TranslationListResponse: {
        type: 'object',
        required: ['data', 'meta'],
        properties: {
          data: {
            type: 'array',
            items: {
              type: 'object',
              required: ['id', 'language', 'slug', 'title', 'translatedAt', 'updatedAt'],
              properties: {
                id: { type: 'string' },
                language: { type: 'string' },
                slug: nullableString,
                title: nullableString,
                status: {
                  type: 'string',
                  enum: ['pending', 'translating', 'ready', 'published', 'failed', 'stale', 'skipped'],
                  description: 'WRITE keys only.',
                },
                translatedAt: { oneOf: [dateTime, { type: 'null' }] },
                updatedAt: { oneOf: [dateTime, { type: 'null' }] },
              },
            },
          },
          meta: { type: 'object', required: ['sourceLanguage'], properties: { sourceLanguage: { type: 'string' } } },
        },
      },
      TranslationRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['language'],
        properties: {
          language: { type: 'string', example: 'de' },
          publish: { type: 'boolean', default: false, description: 'Needs the PUBLISH scope.' },
          replace: {
            type: 'boolean',
            default: false,
            description: 'Translate again over an existing translation, discarding manual edits to it.',
          },
        },
      },
      TranslationRequestResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['id', 'articleId', 'language', 'status'],
            properties: {
              id: { type: 'string' },
              articleId: { type: 'string' },
              language: { type: 'string' },
              status: { type: 'string' },
            },
          },
        },
      },
      MediaResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['id', 'url', 'width', 'height', 'mimeType', 'sizeBytes', 'filename', 'reused', 'createdAt'],
            properties: {
              id: { type: 'string' },
              url: { type: 'string', format: 'uri' },
              width: { type: ['integer', 'null'] },
              height: { type: ['integer', 'null'] },
              mimeType: nullableString,
              sizeBytes: { type: ['integer', 'null'] },
              filename: nullableString,
              reused: { type: 'boolean' },
              createdAt: dateTime,
            },
          },
        },
      },
      Event: {
        type: 'object',
        required: ['id', 'type', 'createdAt', 'apiVersion', 'data'],
        description: 'The same envelope is the body of every webhook request.',
        properties: {
          id: {
            type: 'string',
            example: 'evt_3k9QwZ1mN0aB7cD2eF4g',
            description: 'Dedupe on it across webhooks and the feed.',
          },
          type: { type: 'string', enum: eventTypes },
          createdAt: dateTime,
          apiVersion: { type: 'integer', const: 1 },
          data: {
            type: 'object',
            description:
              'In the feed: identity only, e.g. `{ article: { id, slug, language, status } }`, plus `changes` on article.updated (content, slug, media, tags, series, translations, other). In webhooks: the current published article or translation with `url` and `revision`, the comment with its article, the generation request, or the same identity for removals.',
          },
        },
      },
      EventListResponse: {
        type: 'object',
        required: ['data', 'next', 'hasMore'],
        properties: {
          data: { type: 'array', items: { $ref: '#/components/schemas/Event' } },
          next: {
            ...nullableString,
            description: 'An opaque position; pass it as `after` next time. Unchanged when the page is empty.',
          },
          hasMore: { type: 'boolean' },
        },
      },
      Webhook: {
        type: 'object',
        required: ['id', 'url', 'events', 'active', 'disabledAt', 'lastDeliveryAt', 'lastStatusCode', 'createdAt'],
        properties: {
          id: { type: 'string' },
          url: { type: 'string', format: 'uri' },
          events: { type: 'array', items: { type: 'string' } },
          active: { type: 'boolean' },
          disabledAt: { oneOf: [dateTime, { type: 'null' }], description: 'Switched off after 20 failed attempts.' },
          lastDeliveryAt: { oneOf: [dateTime, { type: 'null' }] },
          lastStatusCode: { type: ['integer', 'null'] },
          createdAt: dateTime,
        },
      },
      WebhookCreate: {
        type: 'object',
        additionalProperties: false,
        required: ['url', 'events'],
        properties: {
          url: { type: 'string', format: 'uri', description: 'A public HTTPS address.' },
          events: eventSelectors,
        },
      },
      WebhookListResponse: {
        type: 'object',
        required: ['data'],
        properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Webhook' } } },
      },
      WebhookCreatedResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            allOf: [
              { $ref: '#/components/schemas/Webhook' },
              {
                type: 'object',
                required: ['secret'],
                properties: { secret: { type: 'string', description: 'Signs every delivery; shown only once.' } },
              },
            ],
          },
        },
      },
      Error: {
        type: 'object',
        required: ['statusCode', 'message'],
        properties: { statusCode: { type: 'integer' }, message: { type: 'string' } },
      },
    },
    responses: Object.fromEntries(
      [
        ['BadRequest', 400, 'Invalid request'],
        ['Unauthorized', 401, 'Missing or invalid API key'],
        ['InsufficientCredits', 402, 'Insufficient article credits'],
        ['Forbidden', 403, 'The key or its member lacks the required scope'],
        ['NotFound', 404, 'Not found'],
        [
          'Conflict',
          409,
          'Edit conflict, media rights review required, or the same Idempotency-Key is running or uncertain',
        ],
        [
          'CursorExpired',
          410,
          'The event cursor is unknown or its event is older than 90 days; resynchronize from the article list',
        ],
        ['IdempotencyMismatch', 422, 'The Idempotency-Key was used for a different request'],
        ['RateLimited', 429, 'Rate limit exceeded'],
        ['ServerError', 500, 'Unexpected server error'],
      ].map(([name, statusCode, description]) => [
        name,
        {
          description,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: { statusCode, message: description },
            },
          },
        },
      ]),
    ),
  },
}

const serialized = await format(JSON.stringify(document), {
  ...(await resolveConfig(outputPath)),
  filepath: outputPath,
})

if (process.argv.includes('--check')) {
  const current = await readFile(outputPath, 'utf8').catch(() => '')
  if (current !== serialized) {
    console.error('openapi/v1.json is stale. Run: bun run openapi:generate')
    process.exit(1)
  }
} else {
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, serialized)
  console.log(`Generated ${outputPath}`)
}
