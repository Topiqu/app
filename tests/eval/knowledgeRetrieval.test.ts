// @vitest-environment node
/**
 * Live eval of knowledge selection on a locally indexed copy of a real site (`knowledgeSite.ts`): the pages the
 * retrieval hands the writer and the linker for an assignment, before any article is written. The assignments
 * are the free-writing cases in tests/eval/.local/free-writing.
 * `AI_EVAL=1 SITE=<slug> CASES=<id,...> vitest run tests/eval/knowledgeRetrieval.test.ts`
 * WHOLE=1 searches the assignment as one query; GATE=<model id> runs the relevance gate on another model;
 * ARTICLE=<result json of the free-writing eval> also links that article with the pages found.
 */
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

import { stubArticlePipeline } from './articlePipeline'
import { retrieveSiteKnowledge } from './knowledgeSite'

type Case = { id: string; topic: string; instructions?: string }

const DIR = join('tests', 'eval', '.local', 'free-writing')
const SITE = process.env.SITE
const WHOLE = process.env.WHOLE === '1'
const GATE = process.env.GATE
const ARTICLE = process.env.ARTICLE
const wanted = process.env.CASES?.split(',').filter(Boolean)
const cases: Case[] = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((file) => file.endsWith('.json'))
      .map((file) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Case)
      .filter((item) => wanted?.includes(item.id))
  : []

const calls = vi.hoisted(() => [] as { model: string; input: number; output: number; ms: number; output_: unknown }[])

vi.mock('ai', async (importOriginal) => {
  const real = await importOriginal<typeof import('ai')>()
  return {
    ...real,
    generateText: async (options: Parameters<typeof real.generateText>[0]) => {
      const started = Date.now()
      const result = await real.generateText(options)
      calls.push({
        model: (options.model as { modelId?: string }).modelId ?? String(options.model),
        input: result.usage.inputTokens ?? 0,
        output: result.usage.outputTokens ?? 0,
        ms: Date.now() - started,
        output_: result.output,
      })
      return result
    },
  }
})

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
const { aiTextPrice } = await import('../../server/utils/ai/spend')

describe.skipIf(process.env.AI_EVAL !== '1' || !SITE || !cases.length)('knowledge retrieval eval', () => {
  beforeAll(async () => {
    const models = await import('../../server/utils/ai/models')
    const registry = await import('../../server/utils/ai/modelRegistry')
    const { default: openAi } = await import('../../server/utils/ai/openai')
    vi.stubGlobal('aiModelProvider', registry.aiModelProvider)
    vi.stubGlobal('aiModel', (...[task, id, site]: Parameters<typeof models.aiModel>) =>
      models.aiModel(task, GATE && task === 'knowledgeSelect' ? GATE : id, site),
    )
    vi.stubGlobal('aiEmbeddingModel', () => openAi.embedding(registry.aiEmbeddingModelId('knowledge')))
    vi.stubGlobal('reportCaughtError', async (message: string, error?: unknown) => console.warn(message, error))
  })

  afterAll(() => vi.unstubAllGlobals())

  /** The linker's pass over a finished article of the free-writing eval, with the targets this retrieval found. */
  const links = async (targets: { url: string; title: string; productId: string | null }[]) => {
    const { linkArticle } = await import('../../server/utils/ai/articleLinks')
    const written = JSON.parse(readFileSync(ARTICLE!, 'utf8')) as { article: { title: string }; content: string }
    vi.stubGlobal('prisma', { article: { findMany: async () => [] } })
    vi.stubGlobal('copyProductImages', async () => {})
    const { content } = await linkArticle(
      'eval',
      { title: written.article.title, content: written.content.replace(/<a [^>]*>([\s\S]*?)<\/a>/g, '$1') },
      'cs',
      { siteTargets: targets },
    )
    const placed = [...content.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    return [`links placed: ${placed.length}`, ...placed.map((match) => `  @ ${match[2]} → ${match[1]}`)]
  }

  it.each(cases)(
    '$id',
    async (item) => {
      const assignment = [item.topic, item.instructions].filter(Boolean).join('\n\n')
      const from = calls.length
      const found = await retrieveSiteKnowledge(SITE!, assignment, !WHOLE)
      const steps = calls.slice(from)
      const cost = steps.reduce((sum, call) => {
        const price = aiTextPrice(call.model, call.input)
        return sum + (call.input * price.input + call.output * price.output) / 1_000_000
      }, 0)
      const queries = steps.flatMap((step) => (step.output_ as { queries?: string[] } | null)?.queries ?? [])
      const selected = (found.shortlist ?? []).filter((entry) => entry.selected)
      const pages = [...new Set(selected.map((entry) => entry.title))]
      const summary = [
        `${item.id} · ${WHOLE ? 'one query' : 'a query per question'} · gate ${GATE ?? 'default'}`,
        ...queries.map((query) => `  ? ${query}`),
        `shortlist ${found.shortlist?.length ?? 0} · selected ${selected.length} excerpts of ${pages.length} pages · link targets ${found.linkTargets.length} · brief ${found.brief?.length ?? 0} characters`,
        ...pages.map((page) => `  + ${page}`),
        'link targets beyond the selected pages:',
        ...found.linkTargets.filter((target) => !pages.includes(target.title)).map((target) => `  > ${target.title}`),
        ...steps.map((step) => `  ${step.model}: ${step.input} in, ${step.output} out, ${step.ms} ms`),
        `$${cost.toFixed(4)}`,
      ].join('\n')
      const linked = ARTICLE ? await links(found.linkTargets) : []
      const report = [summary, ...linked].join('\n')
      const dir = join('tests', 'eval', '.results')
      mkdirSync(dir, { recursive: true })
      const setup = [WHOLE ? 'whole' : 'questions', GATE].filter(Boolean).join('-')
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      writeFileSync(join(dir, `knowledge-retrieval-${item.id}-${setup}-${stamp}.txt`), report)
      console.info(report)
      expect(found.brief).toBeTruthy()
    },
    10 * 60_000,
  )
})
