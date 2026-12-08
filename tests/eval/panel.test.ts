// @vitest-environment node
/**
 * The panel: the whole engine on real sites indexed locally, run the way a new blog runs it. A case is either an
 * assignment (the API's path) or nothing at all (the autopilot picks its topic), on every tier asked. Topic
 * selection, research, knowledge search, writing, review, media and linking are production's code against the
 * local database; only the pictures go to a folder instead of the CDN, and nothing is saved as an article.
 * Sites, their own latest posts and the cases live in tests/eval/.local (gitignored, real companies' content).
 * `AI_EVAL=1 [SITES=a,b] [CASES=id,...] [QUALITY=STANDARD,HIGH] [RUN=name] vitest run tests/eval/panel.test.ts`
 */
import { dirname, join } from 'node:path'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

import { checklist } from './articleChecklist'
import { openSite, siteVoice } from './knowledgeSite'
import { stubArticlePipeline } from './articlePipeline'
import { stubNitroImports } from '../helpers/nitroImports'
import { htmlToText } from '../../shared/utils/articleBlocks'

type Tier = 'STANDARD' | 'HIGH' | 'ULTRA'
type Case = {
  id: string
  site: string
  kind: 'given' | 'mirrored' | 'autopilot'
  topic?: string
  instructions?: string
  /** The site's own post on the same topic, held out of its knowledge. */
  mirrors?: string
  required?: Record<string, string>
  forbidden?: string[]
}
type Call = {
  model: string
  input: number
  output: number
  ms: number
  searches: number
  image?: boolean
  prompt: string
  output_: unknown
}
type Run = { calls: Call[]; errors: string[] }

const FILE = join('tests', 'eval', '.local', 'panel', 'cases.json')
const only = (name: string) => process.env[name]?.split(',').filter(Boolean)
const cases = (existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as Case[]) : []).filter(
  (item) => (only('SITES')?.includes(item.site) ?? true) && (only('CASES')?.includes(item.id) ?? true),
)
const tiers = (only('QUALITY') ?? ['STANDARD', 'HIGH']) as Tier[]
const RUN = process.env.RUN ?? new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
const OUT = join('tests', 'eval', '.results', 'panel', RUN)
const CDN = 'https://cdn.eval.local'

// Cases run side by side, so every model call is filed under the case that made it.
const { runs } = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks')
  return { runs: new AsyncLocalStorage<Run>() }
})

vi.mock('ai', async (importOriginal) => {
  const real = await importOriginal<typeof import('ai')>()
  const modelOf = (model: unknown) => (model as { modelId?: string }).modelId ?? String(model)
  return {
    ...real,
    generateText: async (options: Parameters<typeof real.generateText>[0]) => {
      const started = Date.now()
      const result = await real.generateText(options)
      let output: unknown
      try {
        output = result.output
      } catch {
        output = result.text
      }
      runs.getStore()?.calls.push({
        model: modelOf(options.model),
        input: result.usage.inputTokens ?? 0,
        output: result.usage.outputTokens ?? 0,
        ms: Date.now() - started,
        searches: result.steps
          .flatMap((step) => step.content)
          .filter((part) => part.type === 'tool-call' && /search/i.test(part.toolName)).length,
        prompt: String(options.prompt ?? '').slice(0, 120),
        output_: output,
      })
      return result
    },
    generateImage: async (options: Parameters<typeof real.generateImage>[0]) => {
      const started = Date.now()
      const result = await real.generateImage(options)
      runs.getStore()?.calls.push({
        model: modelOf(options.model),
        input: result.usage?.inputTokens ?? 0,
        output: result.usage?.outputTokens ?? 0,
        ms: Date.now() - started,
        searches: 0,
        image: true,
        prompt: String(options.prompt ?? '').slice(0, 120),
        output_: null,
      })
      return result
    },
  }
})

// Server modules get `useRuntimeConfig` from Nuxt's own import, not from a global.
mockNuxtImport('useRuntimeConfig', () => () => ({ public: { cdnUrl: 'https://cdn.eval.local' } }))

vi.mock('../../server/utils/ai/openai', async () => {
  const { createOpenAI } = await import('@ai-sdk/openai')
  return { default: createOpenAI({ apiKey: process.env.OPENAI_API_KEY ?? process.env.NUXT_OPEN_AI_API_KEY }) }
})

vi.mock('../../server/utils/ai/anthropic', async () => {
  const { createAnthropic } = await import('@ai-sdk/anthropic')
  return { default: createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) }
})

// Only a live run has keys to load: CI has no .env, and reading it there failed the file on import.
if (process.env.AI_EVAL === '1') process.loadEnvFile?.('.env')
await stubArticlePipeline()
// The topic picker's own auto-imports, beyond the writer's.
await stubNitroImports(
  import('../../server/utils/ai/formats'),
  'allowedModulesFor',
  'ARTICLE_FORMAT_NAMES',
  'ARTICLE_MODULE_NAMES',
  'ARTICLE_STRUCTURE_VARIANTS',
  'formatMenu',
  'isStructureVariantFor',
)
await stubNitroImports(import('../../shared/utils/articleTranslations'), 'MARKET_FIT_VERDICTS')
// The media step's, which the other evals switch off.
await stubNitroImports(import('../../server/utils/ai/image'), 'generateImage')
await stubNitroImports(import('../../server/utils/ai/models'), 'aiImageModel')
await stubNitroImports(import('../../server/utils/ai/modelRegistry'), 'aiImageModelId', 'aiEmbeddingModelId')
await stubNitroImports(import('../../server/utils/ai/articleUsage'), 'articleImageUsage', 'articleEmbeddingUsage')
// The spend cap reserves in the database, like the text models' that `stubArticlePipeline` leaves out.
vi.stubGlobal('aiImageSpend', () => ({}))
vi.stubGlobal('aiEmbeddingSpend', () => ({}))
await stubNitroImports(import('../../server/utils/i18n'), 'getServerTranslator')
await stubNitroImports(import('../../server/utils/keywords/refresh'), 'contentHash')
await stubNitroImports(
  import('../../server/utils/mediaLibrary'),
  'registerMediaAsset',
  'usedLibraryImageUrls',
  'hashMedia',
)
await stubNitroImports(import('../../server/utils/xPost'), 'fetchXPost')
await stubNitroImports(import('../../shared/utils/articleEditor'), 'dropBlankLines')
await stubNitroImports(import('../../shared/utils/articleEmbeds'), 'parseXPostUrl', 'xPostHtml')
await stubNitroImports(import('../../shared/utils/contentSlots'), 'applyContentSlots', 'dropAuthoredImages')
await stubNitroImports(import('../../shared/utils/mediaRights'), 'mediaRightsIssues', 'extractArticleMedia')
await stubNitroImports(
  import('../../shared/utils/youtube'),
  'dropYoutubeLinkParagraphs',
  'stripUntrustedIframes',
  'youtubeEmbedUrl',
)
await stubNitroImports(import('../../shared/utils/articleOptimization'), 'articleLinkTarget')
await stubNitroImports(import('../../shared/utils/routes'), 'articlePath')

const { generateArticle } = await import('../../server/utils/ai/article')
const { pickArticleTopic, researchRequest } = await import('../../server/utils/ai/topic')
const { FREE_WRITING_MODULES } = await import('../../server/utils/ai/formats')
const { aiTextPrice } = await import('../../server/utils/ai/spend')
const { uiLanguageOf } = await import('../../shared/utils/language')

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
/** The article as a reader meets it, without the blog's theme. */
const preview = (head: string, language: string, article: Record<string, any>) =>
  `<!doctype html><html lang="${language}"><meta charset="utf-8"><title>${escape(article.title)}</title>
<style>body{max-width:760px;margin:2rem auto;padding:0 16px;font:17px/1.6 Georgia,serif;color:#111}img{max-width:100%;height:auto}
figure{margin:1.5rem 0}figcaption{font:13px sans-serif;color:#666}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px 10px;text-align:left}
.meta{font:13px/1.5 sans-serif;color:#444;background:#f3f3f3;padding:8px 12px;white-space:pre-wrap}.answer{border-left:4px solid #999;padding:.4rem 1rem;background:#fafafa}</style>
<div class="meta">${escape(head)}</div>
${article.articleImageUrl ? `<figure><img src="${article.articleImageUrl}" alt=""></figure>` : ''}
<h1>${escape(article.title)}</h1><p><em>${escape(article.perex ?? '')}</em></p>
${article.answer ? `<div class="answer">${escape(article.answer)}</div>` : ''}
${article.content}
${article.keyTakeaways?.length ? `<h2>·</h2><ul>${article.keyTakeaways.map((line: string) => `<li>${escape(line)}</li>`).join('')}</ul>` : ''}
${article.faq?.length ? `<h2>FAQ</h2>${article.faq.map((entry: { question: string; answer: string }) => `<h3>${escape(entry.question)}</h3><p>${escape(entry.answer)}</p>`).join('')}` : ''}
`.replaceAll(`${CDN}/`, 'media/')

describe.skipIf(process.env.AI_EVAL !== '1' || !cases.length).concurrent('panel', () => {
  const sites = new Map<string, { id: string; db: any }>()

  beforeAll(async () => {
    const models = await import('../../server/utils/ai/models')
    const registry = await import('../../server/utils/ai/modelRegistry')
    const { default: openAi } = await import('../../server/utils/ai/openai')
    vi.stubGlobal('aiModelProvider', registry.aiModelProvider)
    vi.stubGlobal('aiModel', models.aiModel)
    vi.stubGlobal('aiWebSearchTool', models.aiWebSearchTool)
    vi.stubGlobal('aiEmbeddingModel', () => openAi.embedding(registry.aiEmbeddingModelId('knowledge')))
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { cdnUrl: CDN } }))
    vi.stubGlobal('withAiSpend', (_site: string, call: () => unknown) => call())
    // Nitro serves the locale files from its bundled assets; here they are read from the repository.
    vi.stubGlobal('useStorage', (base: string) => {
      const dir = join(...base.replace(/^assets:/, '').split(':'))
      return {
        getKeys: async () =>
          readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
            entry.isDirectory()
              ? readdirSync(join(dir, entry.name)).map((file) => `${entry.name}:${file}`)
              : [entry.name],
          ),
        getItem: async (key: string) => JSON.parse(readFileSync(join(dir, ...key.split(':')), 'utf8')),
      }
    })
    vi.stubGlobal('reportCaughtError', async (message: string, error?: unknown) => {
      runs
        .getStore()
        ?.errors.push(`${message}: ${error instanceof Error ? error.message : String(error ?? '')}`.slice(0, 300))
    })
    // The one thing that is not production's: a picture lands in a folder, not in the bucket behind the CDN.
    vi.stubGlobal('putToCdn', async (key: string, body: Uint8Array) => {
      const file = join(OUT, 'media', key)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, body)
      return `${CDN}/${key}`
    })
    mkdirSync(OUT, { recursive: true })
    // One site after another: each is indexed on first use and its voice is read once, then stored.
    for (const slug of new Set(cases.map((item) => item.site))) {
      sites.set(slug, await openSite(slug))
      await siteVoice(slug).catch((error) => console.warn(`voice of ${slug}`, error))
    }
  }, 60 * 60_000)

  afterAll(async () => {
    for (const { db } of sites.values()) await db.$disconnect?.()
    vi.unstubAllGlobals()
  })

  it.each(cases.flatMap((item) => tiers.map((tier) => ({ ...item, tier, name: `${item.id} ${tier}` }))))(
    '$name',
    async (item) => {
      const { id, db } = sites.get(item.site)!
      const run: Run = { calls: [], errors: [] }
      await runs.run(run, async () => {
        const site = await db.clientSite.findUniqueOrThrow({
          where: { id },
          select: {
            language: true,
            focus: true,
            audience: true,
            keywords: true,
            aiToneOfVoice: true,
            aiControversyLevel: true,
            knowledgeOnly: true,
          },
        })
        const request = item.topic ? { topic: item.topic, instructions: item.instructions } : undefined
        // A new blog's first article: no earlier articles, keyword plan, news or search data to steer the pick.
        const topic = await pickArticleTopic({
          focus: site.focus,
          audience: site.audience,
          keywords: site.keywords,
          language: site.language,
          recentExcerpts: [],
          recentFormats: [],
          recentStructures: [],
          suggestion: undefined,
          searchSignals: [],
          plan: [],
          news: undefined,
          aiQuestions: [],
          recentThemes: [],
          themes: [],
          requested: request,
          plannedTopics: undefined,
          knowledgeOnly: site.knowledgeOnly,
          controversyLevel: site.aiControversyLevel,
          toneOfVoice: site.aiToneOfVoice,
        } as Parameters<typeof pickArticleTopic>[0])
          .then((picked) => picked.topic)
          .catch((error) => {
            run.errors.push(`topic: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300))
            return null
          })
        if (!request && !topic) throw new Error('The autopilot picked no topic')
        const prompt = request
          ? [request.topic, request.instructions].filter(Boolean).join('\n\n')
          : `${topic!.topic}\n\n${topic!.angle}`
        const article = await generateArticle(id, prompt, {
          articleQuality: item.tier,
          research: topic ? researchRequest(topic) : false,
          knowledgeQuery: request ? prompt : `${topic!.topic}\nAngle: ${topic!.angle}`,
          modules: FREE_WRITING_MODULES,
          editorialReview: true,
          noteLanguage: uiLanguageOf(site.language),
        })

        const text = run.calls.filter((call) => !call.image)
        const cost = {
          text: text.reduce((sum, call) => {
            const price = aiTextPrice(call.model, call.input)
            return sum + (call.input * price.input + call.output * price.output) / 1_000_000
          }, 0),
          searches: text.reduce((sum, call) => sum + call.searches, 0) * 0.01,
          // `spend.ts::aiImageSpend`: 8 and 30 USD per million tokens.
          images: run.calls
            .filter((call) => call.image)
            .reduce((sum, call) => sum + (call.input * 8 + call.output * 30) / 1_000_000, 0),
        }
        const host = new URL(
          (await db.clientSite.findUniqueOrThrow({ where: { id }, select: { websiteUrl: true } })).websiteUrl,
        ).host.replace(/^www\./, '')
        const hrefs = [...article.content.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1]!)
        const record = {
          id: item.id,
          site: item.site,
          kind: item.kind,
          tier: item.tier,
          language: site.language,
          mirrors: item.mirrors ?? null,
          topic: topic ? { topic: topic.topic, angle: topic.angle, needsResearch: topic.needsResearch } : null,
          researched: !!article.research,
          approved: article.editorialReview?.approved ?? null,
          revised: article.editorialReview?.revised ?? null,
          issues: article.editorialReview?.issues ?? [],
          checklist: checklist(article, { required: item.required, forbidden: item.forbidden }, site.language),
          parts: {
            words: htmlToText(article.content).split(/\s+/).filter(Boolean).length,
            cover: !!article.articleImageUrl,
            images: (article.content.match(/<img\b/gi) ?? []).length,
            generatedImages: run.calls.filter((call) => call.image).length,
            videos: (article.content.match(/<iframe\b|data-type="youtube"/gi) ?? []).length,
            tables: (article.content.match(/<table\b/gi) ?? []).length,
            siteLinks: hrefs.filter((href) => href.includes(host)).length,
            faq: article.faq?.length ?? 0,
            answer: !!article.answer,
            sources: article.sources?.length ?? 0,
          },
          costUsd: Number((cost.text + cost.searches + cost.images).toFixed(3)),
          cost,
          seconds: Math.round(run.calls.reduce((sum, call) => sum + call.ms, 0) / 1000),
          errors: run.errors,
          article: {
            title: article.title,
            perex: article.perex,
            answer: article.answer,
            faq: article.faq,
            keyTakeaways: article.keyTakeaways,
            articleImageUrl: article.articleImageUrl,
            sources: article.sources,
          },
          content: article.content,
          steps: run.calls,
        }
        const name = `${item.id}-${item.tier}`
        writeFileSync(join(OUT, `${name}.json`), JSON.stringify(record, null, 1))
        const head = `${item.id} · ${item.tier} · ${record.approved ? 'approved' : 'HELD'} · ${record.parts.words} words · $${record.costUsd} · ${record.seconds} s${topic && !request ? `\npicked topic: ${topic.topic}` : ''}${record.issues.length ? `\n${record.issues.map((issue: { code: string; blocking?: boolean; note: string }) => `${issue.blocking ? '! ' : ''}${issue.code}: ${issue.note}`).join('\n')}` : ''}`
        writeFileSync(join(OUT, `${name}.html`), preview(head, site.language, { ...article }))
        console.info(name, record.approved, `$${record.costUsd}`)
        expect(article.content.length).toBeGreaterThan(500)
      })
    },
    40 * 60_000,
  )
})
