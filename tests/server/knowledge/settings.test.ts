// @vitest-environment node
import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let body: unknown
const update = vi.fn()
const requireKnowledgeAccess = vi.fn()
const requireAiPlan = vi.fn()

beforeEach(() => {
  body = { knowledgeOnly: true }
  requireKnowledgeAccess.mockResolvedValue({ clientSiteId: 'site1', db: { clientSite: { update } } })
  requireAiPlan.mockResolvedValue({ plan: 'STARTER' })
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireKnowledgeAccess', requireKnowledgeAccess)
  vi.stubGlobal('requireAiPlan', requireAiPlan)
  vi.stubGlobal('readValidatedBody', async (_event: unknown, parse: (input: unknown) => unknown) => parse(body))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const route = async () =>
  (await import('../../../server/api/knowledge/settings.put')).default as (event: unknown) => Promise<unknown>

describe('knowledge settings route', () => {
  it('saves knowledge-only writing on any AI plan', async () => {
    expect(await (await route())({})).toEqual({ knowledgeOnly: true })
    expect(update).toHaveBeenCalledWith({ where: { id: 'site1' }, data: { knowledgeOnly: true } })
  })

  it('stops at the guard or the AI plan check before writing', async () => {
    requireKnowledgeAccess.mockRejectedValueOnce(createError({ statusCode: 403 }))
    await expect((await route())({})).rejects.toMatchObject({ statusCode: 403 })
    requireAiPlan.mockRejectedValueOnce(createError({ statusCode: 403 }))
    await expect((await route())({})).rejects.toMatchObject({ statusCode: 403 })
    expect(update).not.toHaveBeenCalled()
  })

  it('accepts only a boolean', async () => {
    body = { knowledgeOnly: 'yes' }
    await expect((await route())({})).rejects.toThrow()
    expect(update).not.toHaveBeenCalled()
  })
})
