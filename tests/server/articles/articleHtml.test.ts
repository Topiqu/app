// @vitest-environment node

import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ID = '0e64f45c-5e16-4f35-910f-e4a0d115d67d'
const site = { id: 'tenant-a', domain: 'blog.example.com', discloseAiContent: true }
const access = vi.fn()
const load = vi.fn()
const header = vi.fn()
const findSite = vi.fn()
const db = { clientSite: { findUnique: findSite } }
let params: Record<string, string>
let query: Record<string, string>

const parsed = (value: () => unknown) => async (_event: unknown, parse: (input: unknown) => unknown) => parse(value())
const run = async () => (await import('../../../server/api/articles/[id]/html.get')).default({} as never)

beforeEach(() => {
  vi.clearAllMocks()
  params = { id: ID }
  query = {}
  access.mockResolvedValue({ user: { id: 'editor' }, article: { userId: 'ai-author', clientSiteId: 'tenant-a' } })
  findSite.mockResolvedValue(site)
  load.mockResolvedValue({ id: ID, title: 'Draft', content: '<h2>Nadpis</h2>', status: 'draft' })
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('LANGUAGE_OPTIONS', ['en', 'cs'])
  vi.stubGlobal(
    'getValidatedRouterParams',
    parsed(() => params),
  )
  vi.stubGlobal(
    'getValidatedQuery',
    parsed(() => query),
  )
  vi.stubGlobal('setResponseHeader', header)
  vi.stubGlobal('requireArticleAccess', access)
  vi.stubGlobal('getEnhancedPrisma', async () => db)
  vi.stubGlobal('loadOwnedArticleV1', load)
})
afterEach(() => vi.unstubAllGlobals())

describe('article HTML for copying', () => {
  it("returns only the article's HTML, read through the editor's own client", async () => {
    query = { language: 'cs' }
    await expect(run()).resolves.toEqual({ html: '<h2>Nadpis</h2>' })
    expect(access).toHaveBeenCalledWith({}, ID)
    expect(load).toHaveBeenCalledWith('tenant-a', ID, { site, format: 'html', language: 'cs' }, db)
    expect(header).toHaveBeenCalledWith({}, 'Cache-Control', 'private, no-store')
  })

  it('reads nothing for someone who may not edit the article', async () => {
    access.mockRejectedValue(createError({ statusCode: 403 }))
    await expect(run()).rejects.toMatchObject({ statusCode: 403 })
    expect(findSite).not.toHaveBeenCalled()
    expect(load).not.toHaveBeenCalled()
  })

  it('hides an article the policies do not let the editor read', async () => {
    load.mockResolvedValue(null)
    await expect(run()).rejects.toMatchObject({ statusCode: 404 })
  })

  it('rejects an ID or a language it cannot know before any lookup', async () => {
    params = { id: "1' OR 1=1" }
    await expect(run()).rejects.toThrow()
    params = { id: ID }
    query = { language: 'xx' }
    await expect(run()).rejects.toThrow()
    expect(access).not.toHaveBeenCalled()
  })
})
