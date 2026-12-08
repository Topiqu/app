import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/aiUsage'), 'recordAiUsage')
  await stubNitroImports(import('../../../server/utils/ai/articleUsage'), 'withArticleUsageStage', 'bindArticleUsage')
  await stubNitroImports(import('../../../server/utils/ai/articleStream'), 'articleWriterStream')
  await stubNitroImports(import('../../../server/utils/databaseJson'), 'toDatabaseJson')
  await stubNitroImports(
    import('../../../server/utils/articleGenerationAudit'),
    'auditArticleStep',
    'createArticleGenerationAudit',
  )
}

beforeEach(() => vi.resetModules())
afterEach(() => vi.unstubAllGlobals())

const setup = async (
  failure: 'plan' | 'lookup' | 'reservation' | 'session',
  articleQuality = 'STANDARD',
  options?: Record<string, unknown>,
) => {
  const log = vi.fn().mockResolvedValue({})
  const settle = vi.fn()
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('useServerI18n', async () => ({ translate: (key: string) => key }))
  vi.stubGlobal('getSessionUser', async () => ({ id: 'author-1', clientSiteId: 'tenant-1' }))
  vi.stubGlobal('requireTenantScope', vi.fn())
  vi.stubGlobal('ensureMinAccountAge', vi.fn())
  vi.stubGlobal('readValidatedBody', async (_event: unknown, parse: (value: unknown) => unknown) =>
    parse({ prompt: 'Private editorial prompt', ...(options ? { options } : {}) }),
  )
  vi.stubGlobal('getIp', () => '203.0.113.4')
  vi.stubGlobal('prisma', {
    clientSite: {
      findUnique: async () => {
        if (failure === 'lookup') throw new Error('Lookup failed')
        return { plan: failure === 'plan' ? 'BASIC' : 'PRO', articleQuality }
      },
    },
  })
  vi.stubGlobal('aiModelId', () => 'test-model')
  const reserve = vi.fn(async (...args: unknown[]) => {
    if (failure === 'reservation') throw new Error('No credits')
    return { id: 'operation-1', reserved: args[4] }
  })
  vi.stubGlobal('reserveArticleCredit', reserve)
  vi.stubGlobal('createGenerationSession', async () => {
    throw new Error('Recovery session unavailable')
  })
  vi.stubGlobal('settleArticleCredit', settle)
  vi.stubGlobal('logAction', log)
  vi.stubGlobal('reportCaughtError', vi.fn())
  const handler = (await import('../../../server/api/articles/generate/index.post')).default
  return { run: () => handler({} as never), log, settle, reserve }
}

describe('manual generation preflight audit', () => {
  it.each([
    ['STANDARD', 'STANDARD', 1],
    // The former middle level reads as the base one, at its price.
    ['HIGH', 'STANDARD', 1],
    ['ULTRA', 'ULTRA', 3],
  ] as const)('reserves the saved %s price before starting provider work', async (quality, written, amount) => {
    const { run, reserve, settle } = await setup('session', quality)
    await expect(run()).rejects.toThrow('Recovery session unavailable')
    expect(reserve).toHaveBeenCalledWith(
      'tenant-1',
      'MANUAL_ARTICLE',
      expect.any(String),
      expect.objectContaining({
        articleQuality: written,
        models: expect.objectContaining({ writer: 'claude-sonnet-5-5' }),
        writerEffort: 'high',
        creditsRequired: amount,
      }),
      amount,
    )
    expect(settle).toHaveBeenCalledWith(expect.objectContaining({ reserved: amount }), false, expect.anything())
  })

  it('reserves the quality the author picked for this article over the saved one', async () => {
    const { run, reserve } = await setup('session', 'STANDARD', {
      quality: 'ULTRA',
      format: 'guide',
      modules: ['answer'],
      research: { enabled: false, depth: 'standard', fallbackWithoutResearch: true },
    })
    await expect(run()).rejects.toThrow('Recovery session unavailable')
    expect(reserve).toHaveBeenCalledWith(
      'tenant-1',
      'MANUAL_ARTICLE',
      expect.any(String),
      expect.objectContaining({ articleQuality: 'ULTRA', creditsRequired: 3 }),
      3,
    )
  })

  it.each([
    ['plan', 'MANUAL_GENERATION_REJECTED', 'preflight'],
    ['lookup', 'MANUAL_GENERATION_FAILED', 'preflight'],
    ['reservation', 'MANUAL_GENERATION_REJECTED', 'reservation'],
    ['session', 'MANUAL_GENERATION_FAILED', 'session'],
  ] as const)('records %s failures with the attempt ID before streaming starts', async (failure, action, stage) => {
    const { run, log, settle } = await setup(failure)
    await expect(run()).rejects.toThrow()
    const entries = log.mock.calls.map(([entry]) => entry)
    const started = entries.find((entry) => entry.action === 'MANUAL_GENERATION_STARTED')
    expect(entries.find((entry) => entry.action === action).metadata).toMatchObject({
      stage,
      attemptId: started.metadata.attemptId,
    })
    expect(JSON.stringify(entries)).not.toContain('Private editorial prompt')
    if (failure === 'session')
      expect(settle).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'operation-1' }),
        false,
        expect.objectContaining({ stage: 'session' }),
      )
    else expect(settle).not.toHaveBeenCalled()
  })
})

describe('manual generation stream billing', () => {
  type Part = { type: 'partial'; output: Record<string, unknown> } | { type: 'error'; error: Error }

  /** `parts` is what the writer streams; `stop` makes it hang until the author presses Stop. */
  const stream = async ({ parts = [] as Part[], stop = false, researchSources = [] as string[] } = {}) => {
    const { settle, log } = await setup('session')
    const article = { title: 'Written', perex: 'Intro', content: '<p>Body</p>', sources: [] }
    const finish = vi.fn()
    settle.mockResolvedValue({ available: 4 })
    vi.stubGlobal('createGenerationSession', async () => ({ id: 'session-1' }))
    vi.stubGlobal('checkpointGeneration', vi.fn())
    vi.stubGlobal('finishGenerationSession', finish)
    vi.stubGlobal('recordAiUsage', vi.fn())
    vi.stubGlobal('calculateArticleMetrics', () => ({ totalWords: 1, savedAmount: 0, savedTimeMinutes: 0 }))
    vi.stubGlobal(
      'hasUsefulGenerationSnapshot',
      (await import('../../../server/utils/articleGenerationRecovery')).hasUsefulGenerationSnapshot,
    )
    vi.stubGlobal('prisma', {
      clientSite: { findUnique: async () => ({ plan: 'PRO', articleQuality: 'STANDARD' }) },
      articleGenerationSession: { findUnique: async () => ({ failureReason: stop ? 'USER_STOP_REQUESTED' : null }) },
    })
    let writerSignal!: AbortSignal
    vi.stubGlobal('streamArticle', async (_tenant: string, _prompt: string, options: { writerSignal: AbortSignal }) => {
      writerSignal = options.writerSignal
      return {
        result: { output: Promise.resolve(article), usage: Promise.resolve({ totalTokens: 900 }) },
        finalize: async (object: unknown) => ({ ...(object as object), articleImageUrl: '', articleImageCredit: null }),
        review: async (draft: unknown) => draft,
        researchTokens: 0,
        research: { status: 'skipped' },
        researchSources,
        knowledge: null,
        editorialReview: null,
        editorialTokens: 0,
        linkTokens: 0,
        completionTokens: 0,
      }
    })
    vi.stubGlobal('articleWriterStream', async function* () {
      for (const part of parts) yield part
      if (stop)
        await new Promise((_, reject) =>
          writerSignal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
        )
    })
    let work: Promise<unknown> = Promise.resolve()
    const handler = (await import('../../../server/api/articles/generate/index.post')).default
    const response = (await handler({
      waitUntil: (promise: Promise<unknown>) => (work = promise),
    } as never)) as Response
    const events = (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.type !== 'heartbeat')
    await work
    return { events, settle, finish, log }
  }

  it('charges the reserved article once the run completes', async () => {
    const { events, settle } = await stream()
    expect(settle).toHaveBeenCalledTimes(1)
    expect(settle).toHaveBeenCalledWith(expect.objectContaining({ id: 'operation-1' }), true, expect.anything())
    expect(events.find((entry) => entry.type === 'billing')).toEqual({
      type: 'billing',
      articlesCharged: 1,
      articlesRemaining: 4,
    })
    expect(events.some((entry) => entry.type === 'error')).toBe(false)
  })

  it('returns the credit on a provider failure and never shows the provider’s message', async () => {
    const { events, settle, finish } = await stream({
      parts: [{ type: 'error', error: new Error('Provider 500: org-1234 quota for sk-live-key exceeded') }],
    })
    expect(settle.mock.calls.map(([, charge]) => charge)).toEqual([false])
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'FAILED', charged: false }))
    expect(events.find((entry) => entry.type === 'error')).toMatchObject({
      message: 'articles.editor.aiContentFailed',
      creditReturned: true,
    })
    expect(JSON.stringify(events)).not.toContain('sk-live-key')
  })

  it('charges a stopped run only when the author can restore what it wrote', async () => {
    const written = await stream({ stop: true, parts: [{ type: 'partial', output: { content: '<p>Half</p>' } }] })
    expect(written.settle).toHaveBeenCalledWith(
      expect.anything(),
      true,
      expect.objectContaining({ interrupted: true, recoverable: true }),
    )

    const empty = await stream({ stop: true, parts: [{ type: 'partial', output: { content: '<p></p>' } }] })
    expect(empty.settle.mock.calls.map(([, charge]) => charge)).toEqual([false])
    expect(empty.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'INTERRUPTED', charged: false }))
  }, 15_000)
})

beforeEach(stubImports)
