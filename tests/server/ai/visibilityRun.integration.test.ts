// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { callRoute, createFixtures, databaseEnabled, stubServerRuntime, testDb } from '../../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('AI visibility prompt runs on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const providerError = 'Provider 429: billing hard limit for org-secret reached'
  const runVisibilityPrompt = vi.fn()
  let premium: string
  let pro: string
  let owner: string
  let proOwner: string
  let analyst: string

  const prompt = async (clientSiteId: string) =>
    (await db.aiVisibilityPrompt.create({ data: { clientSiteId, text: `Best ponds ${fixtures.tag}`, language: 'en' } }))
      .id
  const run = async (userId: string, tenant: string, id: string) =>
    callRoute('ai-visibility/prompts/[id]/run.post.ts', {
      user: await fixtures.signIn(userId, tenant),
      params: { id },
      method: 'POST',
    })

  beforeAll(async () => {
    await stubServerRuntime()
    vi.stubGlobal('runVisibilityPrompt', runVisibilityPrompt)
    premium = await fixtures.tenant({ plan: 'CUSTOM' })
    pro = await fixtures.tenant({ plan: 'PRO' })
    owner = await fixtures.user()
    proOwner = await fixtures.user()
    analyst = await fixtures.user()
    await fixtures.member(premium, owner, 'OWNER')
    await fixtures.member(premium, analyst, 'MEMBER', ['ANALYTICS_READ'])
    await fixtures.member(pro, proOwner, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('runs only the caller’s own prompt, on Premium, with AI_USE', async () => {
    const foreign = await prompt(pro)
    await expect(run(owner, premium, foreign)).rejects.toMatchObject({ statusCode: 404 })
    await expect(run(proOwner, pro, foreign)).rejects.toMatchObject({ statusCode: 403 })
    await expect(run(analyst, premium, await prompt(premium))).rejects.toMatchObject({
      statusCode: 403,
      message: 'Missing tenant scope: AI_USE',
    })
    expect(runVisibilityPrompt).not.toHaveBeenCalled()
  })

  it('keeps provider error text out of the response', async () => {
    const id = (await db.aiVisibilityPrompt.findFirstOrThrow({ where: { clientSiteId: premium } })).id
    runVisibilityPrompt.mockResolvedValueOnce({ status: 'failed', error: providerError, providers: [] })
    const failed = run(owner, premium, id)
    await expect(failed).rejects.toMatchObject({ statusCode: 502, message: 'visibility.messages.failed' })

    runVisibilityPrompt.mockResolvedValueOnce({
      status: 'completed',
      providers: [
        { status: 'failed', runId: 'run-1', provider: 'openai', model: 'gpt', error: providerError },
        { status: 'completed', runId: 'run-2', provider: 'gemini', model: 'flash', mentioned: true },
      ],
    })
    const partial = await run(owner, premium, id)
    expect(JSON.stringify(partial)).not.toContain('org-secret')
    expect(partial.providers[1]).toMatchObject({ status: 'completed', mentioned: true })
  })
})
