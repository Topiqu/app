// @vitest-environment node
/**
 * Live eval of free writing on a real blog, before any deploy: the production pipeline (writer, assignment check,
 * copy desk with the live fact check, revision) on the blog's own context, tone, voice samples and knowledge brief,
 * saved from API v1 into tests/eval/.local/free-writing/<case>.json. Media and linking are left out.
 * Costs real tokens: `AI_EVAL=1 CASES=<id,...> vitest run tests/eval/freeWriting.test.ts`.
 */
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

import type { VoiceProfile } from '../../shared/utils/voiceProfile'

import { stubArticlePipeline } from './articlePipeline'
import { retrieveSiteKnowledge } from './knowledgeSite'
import { htmlToText } from '../../shared/utils/articleBlocks'
import { checklist, checklistLines } from './articleChecklist'

type Case = {
  id: string
  topic: string
  instructions?: string
  articleQuality: 'STANDARD' | 'HIGH' | 'ULTRA'
  site: {
    name: string
    domain: string
    websiteUrl: string | null
    language: string
    focus: string | null
    audience: string | null
    keywords: string[]
    toneOfVoice: string | null
    voice: Omit<VoiceProfile, 'edited'> | null
  }
  knowledge: { brief: string | null; links: { url: string; title: string; product: boolean }[]; sources: string[] }
  /** A site indexed locally (`knowledgeSite.ts`): the knowledge comes from the real retrieval, not the saved brief. */
  localSite?: string
  /** What the assignment asks for: a label and the pattern (case-insensitive) that shows the article answers it. */
  required?: Record<string, string>
  /** Patterns the finished article must not contain. */
  forbidden?: string[]
}

const DIR = join('tests', 'eval', '.local', 'free-writing')
const wanted = process.env.CASES?.split(',').filter(Boolean)
const cases: Case[] = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((file) => file.endsWith('.json'))
      .map((file) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Case)
      .filter((item) => !wanted || wanted.includes(item.id))
  : []
const byId = new Map(cases.map((item) => [item.id, item]))

// Every model call, in order, for the step-by-step record and the cost.
const calls = vi.hoisted(
  () =>
    [] as {
      model: string
      input: number
      output: number
      ms: number
      searches?: number
      prompt: string
      output_: unknown
    }[],
)
// REPLAY=<result json,...>: the writer's first draft of an earlier run, so a review change is measured on the same
// text, and that run's knowledge search and selection, so the review reads the draft against the same materials.
// Keyed by the prompt, or by the 120 characters of it a result file keeps.
const replays = vi.hoisted(() => new Map<string, unknown>())

vi.mock('ai', async (importOriginal) => {
  const real = await importOriginal<typeof import('ai')>()
  return {
    ...real,
    generateText: async (options: Parameters<typeof real.generateText>[0]) => {
      const key =
        typeof options.prompt === 'string'
          ? [options.prompt, options.prompt.slice(0, 120)].find((candidate) => replays.has(candidate))
          : undefined
      const replay = key === undefined ? undefined : replays.get(key)
      if (key !== undefined && replay) {
        replays.delete(key)
        const model = (options.model as { modelId?: string }).modelId ?? String(options.model)
        calls.push({
          model,
          input: 0,
          output: 0,
          ms: 0,
          prompt: `REPLAY ${String(options.prompt).slice(0, 100)}`,
          output_: replay,
        })
        return {
          output: replay,
          text: JSON.stringify(replay),
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        }
      }
      // Another verifier than production's may need longer than its 180 s, and Sonnet rejects a forced tool choice.
      const verifier = options.tools && 'web_search' in options.tools ? process.env.VERIFIER : undefined
      const started = Date.now()
      const result = await real.generateText(
        verifier
          ? {
              ...options,
              ...(verifier.startsWith('claude') ? { toolChoice: undefined } : {}),
              abortSignal: AbortSignal.timeout(600_000),
            }
          : options,
      )
      const searches = result.steps
        .flatMap((step) => step.content)
        .filter((part) => part.type === 'tool-call' && /search/i.test(part.toolName)).length
      let output: unknown
      try {
        output = result.output
      } catch {
        output = result.text
      }
      calls.push({
        model: (options.model as { modelId?: string }).modelId ?? String(options.model),
        input: result.usage.inputTokens ?? 0,
        output: result.usage.outputTokens ?? 0,
        ms: Date.now() - started,
        searches,
        prompt: String(options.prompt ?? '').slice(0, 120),
        output_: output,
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

vi.mock('../../server/utils/ai/voiceProfile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/utils/ai/voiceProfile')>()),
  voiceProfileFor: async ({ id }: { id: string }) => {
    const voice = byId.get(id)?.site.voice
    return voice ? { ...voice, edited: true } : null
  },
}))

// Only a live run has keys to load: CI has no .env, and reading it there failed the file on import.
if (process.env.AI_EVAL === '1') process.loadEnvFile?.('.env')
await stubArticlePipeline()

const { generateArticle, streamArticle } = await import('../../server/utils/ai/article')
const { articleWriterStream } = await import('../../server/utils/ai/articleStream')
const { FREE_WRITING_MODULES } = await import('../../server/utils/ai/formats')
const { aiTextPrice } = await import('../../server/utils/ai/spend')

// QUALITY=<STANDARD|HIGH|ULTRA> runs the cases at another tier than they store. For experiments beyond the tiers:
// WRITER=<model id> writes with another model (DRAFT_ONLY=1 stops after its first draft) and VERIFIER=<model id>
// runs the live fact check on it. STREAM=1 takes the editor's flow, where the writer streams, not the autopilot's.
const QUALITY = process.env.QUALITY as Case['articleQuality'] | undefined
const WRITER = process.env.WRITER
const VERIFIER = process.env.VERIFIER
const DRAFT_ONLY = process.env.DRAFT_ONLY === '1'
const STREAM = process.env.STREAM === '1'

describe.skipIf(process.env.AI_EVAL !== '1' || !cases.length)('free writing eval', () => {
  beforeAll(async () => {
    const models = await import('../../server/utils/ai/models')
    const registry = await import('../../server/utils/ai/modelRegistry')
    const { default: openAi } = await import('../../server/utils/ai/openai')
    const chosen = (task: string, id?: string) =>
      WRITER && task === 'articleWriter' ? WRITER : VERIFIER && task === 'articleResearch' ? VERIFIER : id
    vi.stubGlobal('aiModelProvider', registry.aiModelProvider)
    vi.stubGlobal('aiModel', (...[task, id, site]: Parameters<typeof models.aiModel>) =>
      models.aiModel(task, chosen(task, id), site),
    )
    vi.stubGlobal('aiWebSearchTool', (...[task, depth, id]: Parameters<typeof models.aiWebSearchTool>) =>
      models.aiWebSearchTool(task, depth, chosen(task, id)),
    )
    vi.stubGlobal('reportCaughtError', async (message: string, error?: unknown) => console.warn(message, error))
    vi.stubGlobal('prisma', {
      clientSite: {
        findFirstOrThrow: async ({ where }: { where: { id: string } }) => {
          const { site, articleQuality: stored } = byId.get(where.id)!
          const articleQuality = QUALITY ?? stored
          return {
            name: site.name,
            domain: site.domain,
            websiteUrl: site.websiteUrl,
            plan: 'STARTER',
            features: [],
            language: site.language,
            focus: site.focus,
            keywords: site.keywords,
            audience: site.audience,
            tags: [],
            aiToneOfVoice: site.toneOfVoice,
            aiControversyLevel: 'LOW',
            articleQuality,
            communityInsight: null,
            voiceProfile: null,
            voiceProfileAt: null,
            knowledgeOnly: true,
            freeWriting: true,
          }
        },
      },
      // The blog's other articles as link targets: none here, so links go to the publisher's pages and products.
      article: { findMany: async () => [] },
    })
    vi.stubGlobal('copyProductImages', async () => {})
    vi.stubGlobal('aiEmbeddingModel', () => openAi.embedding(registry.aiEmbeddingModelId('knowledge')))
    vi.stubGlobal('retrieveKnowledge', async (id: string, topic: string) => {
      const { knowledge, localSite } = byId.get(id)!
      if (localSite) return retrieveSiteKnowledge(localSite, topic)
      return {
        brief: knowledge.brief,
        publicUrls: [...new Set(knowledge.brief?.match(/https?:\/\/[^\s)"']+/g) ?? [])],
        linkTargets: knowledge.links.map(({ url, title, product }) => ({
          url,
          title,
          productId: product ? url : null,
        })),
        pages: [],
        used: [],
        names: knowledge.sources,
        tokens: 0,
      }
    })
    // Pictures come after the text and cost searches; this eval reads the text and its links.
    vi.stubGlobal('finalizeArticle', async (article: { content: string }) => ({
      ...article,
      content: article.content.replace(/\s*\[\[IMAGE\d+\]\]\s*/g, '\n'),
      articleImageUrl: null,
    }))
  })

  afterAll(() => vi.unstubAllGlobals())

  it.each(cases)(
    '$id',
    async (item) => {
      const prompt = [item.topic, item.instructions].filter(Boolean).join('\n\n')
      for (const file of process.env.REPLAY?.split(',').filter(Boolean) ?? []) {
        const earlier = JSON.parse(readFileSync(file, 'utf8')) as {
          id: string
          steps: { prompt: string; output_: unknown }[]
        }
        if (earlier.id !== item.id) continue
        const has = (step: { output_: unknown }, field: string) =>
          !!step.output_ && typeof step.output_ === 'object' && field in step.output_
        const draft = earlier.steps.find((step) => has(step, 'content') && has(step, 'title'))
        if (draft) replays.set(prompt, draft.output_)
        for (const step of earlier.steps)
          if (has(step, 'queries') || has(step, 'relevant')) replays.set(step.prompt, step.output_)
      }
      const from = calls.length
      let partials = 0
      const written = async () => {
        if (!STREAM)
          return generateArticle(item.id, prompt, {
            research: false,
            knowledgeQuery: prompt,
            modules: FREE_WRITING_MODULES,
            editorialReview: !DRAFT_ONLY,
            noteLanguage: 'cs',
          })
        // The editor's flow: the writer streams its draft, then the same review and finish.
        const generation = await streamArticle(item.id, prompt, {
          research: false,
          modules: FREE_WRITING_MODULES,
          noteLanguage: 'cs',
        })
        for await (const part of articleWriterStream(generation.result)) {
          if (part.type === 'error') throw part.error
          if (part.type === 'partial') partials++
        }
        const draft = await generation.result.output
        const finished = await generation.finalize(await generation.review(structuredClone(draft)))
        return { ...finished, editorialReview: generation.editorialReview }
      }
      const article = await written()
      const steps = calls.slice(from)
      // A proofreading call returns bare corrections; a revision's edits also say where they insert.
      const proofread = steps.flatMap((step) => {
        const output = step.output_ as { edits?: { find: string; replace: string; insertAfter?: boolean }[] } | null
        const edits = output && typeof output === 'object' ? output.edits : undefined
        return edits?.length && edits.every((edit) => edit.insertAfter === undefined) ? edits : []
      })
      // Tokens plus the providers' fee per web search, as `spend.ts` settles it.
      const cost = steps.reduce((sum, call) => {
        const price = aiTextPrice(call.model, call.input)
        return sum + (call.input * price.input + call.output * price.output) / 1_000_000 + (call.searches ?? 0) * 0.01
      }, 0)
      const issues = article.editorialReview?.issues ?? []
      const list = checklist(article, {
        required: item.required,
        forbidden: item.forbidden,
        links: item.knowledge.links,
      })
      const record = {
        id: item.id,
        writer: steps[0]?.model,
        checklist: list,
        costUsd: Number(cost.toFixed(3)),
        approved: article.editorialReview?.approved ?? null,
        revised: article.editorialReview?.revised ?? null,
        issues,
        resolved: article.editorialReview?.resolvedIssues ?? [],
        proofread,
        streamedPartials: STREAM ? partials : null,
        seconds: Math.round(steps.reduce((sum, call) => sum + call.ms, 0) / 1000),
        article: { title: article.title, perex: article.perex, answer: article.answer, faq: article.faq },
        content: article.content,
        steps,
      }
      const dir = join('tests', 'eval', '.results')
      mkdirSync(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const setup = [
        QUALITY ?? item.articleQuality,
        WRITER,
        VERIFIER && `verified-${VERIFIER}`,
        DRAFT_ONLY && 'draft',
        STREAM && 'stream',
      ]
        .filter(Boolean)
        .join('-')
      const name = `free-writing-${item.id}${setup ? `-${setup}` : ''}-${stamp}`
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(record, null, 1))
      writeFileSync(
        join(dir, `${name}.txt`),
        [
          `# ${article.title}`,
          article.perex,
          `Odpověď: ${article.answer ?? ''}`,
          htmlToText(article.content.replace(/<h([23])[^>]*>/g, '\n\n## ').replace(/<li[^>]*>/g, '\n- ')),
          'FAQ:',
          ...(article.faq ?? []).map(
            (entry: { question: string; answer: string }) => `- ${entry.question}\n  ${entry.answer}`,
          ),
          `\n${record.writer} · $${record.costUsd} · ${record.seconds} s · schváleno: ${record.approved}`,
          ...checklistLines(list),
          ...proofread.map((edit) => `korektura: ${edit.find} → ${edit.replace}`),
          ...(STREAM ? [`průběžných částí při psaní: ${partials}`] : []),
          ...issues.map((issue) => `! ${issue.code}${issue.blocking ? ' (blocking)' : ''}: ${issue.note}`),
        ].join('\n'),
      )
      console.info(item.id, `${list.words} words`, `$${record.costUsd}`, `approved: ${record.approved}`)

      const text = htmlToText(
        `${article.content} ${(article.faq ?? []).map((entry: { answer: string }) => entry.answer).join(' ')}`,
      )
      for (const pattern of item.forbidden ?? []) expect(text, pattern).not.toMatch(new RegExp(pattern, 'i'))
    },
    30 * 60_000,
  )
})
