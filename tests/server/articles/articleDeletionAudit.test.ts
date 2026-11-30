import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubEventLog } from '../../helpers/eventLog'

beforeEach(() => vi.resetModules())
afterEach(() => vi.unstubAllGlobals())

const setup = async () => {
  const log = vi.fn().mockResolvedValue({})
  const remove = vi
    .fn()
    .mockResolvedValue({ id: 'article-1', clientSiteId: 'tenant-1', title: 'Article title', status: 'published' })
  const invalidate = vi.fn()
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('useServerI18n', async () => ({ translate: (key: string) => key }))
  vi.stubGlobal('requireTenantScope', async () => ({
    user: { id: 'author-1', clientSiteId: 'tenant-1' },
    membership: {},
  }))
  const db = { article: { findUnique: async () => ({ userId: 'author-1' }), delete: remove } }
  vi.stubGlobal('getEnhancedPrisma', async () => ({
    ...db,
    $transaction: (run: (tx: typeof db) => unknown) => run(db),
  }))
  vi.stubGlobal('getIp', () => '203.0.113.4')
  vi.stubGlobal('articlePublicPaths', async () => ['/cs/clanky/article'])
  vi.stubGlobal('logAction', log)
  vi.stubGlobal('reportCaughtError', vi.fn().mockRejectedValue(new Error('Reporter unavailable')))
  vi.stubGlobal('invalidateFeed', invalidate)
  const events = stubEventLog()
  vi.stubGlobal('announceArticle', vi.fn())
  vi.stubGlobal('deleteArticle', (await import('../../../server/utils/articleDelete')).deleteArticle)
  const handler = (await import('../../../server/api/articles/[id]/index.delete')).default
  return { run: () => handler({ context: { params: { id: 'article-1' } } } as never), log, remove, invalidate, events }
}

describe('article deletion audit', () => {
  it('records the deleted article and actor without storing the body', async () => {
    const { run, log } = await setup()
    await expect(run()).resolves.toEqual({ success: true })
    expect(log).toHaveBeenCalledWith({
      action: 'ARTICLE_DELETED',
      userId: 'author-1',
      clientSiteId: 'tenant-1',
      ip: '203.0.113.4',
      metadata: { articleId: 'article-1', title: 'Article title', status: 'published' },
    })
  })

  it('does not report a deletion when the database write fails', async () => {
    const { run, log, remove } = await setup()
    remove.mockRejectedValue(new Error('Deletion failed'))
    await expect(run()).rejects.toThrow('Deletion failed')
    expect(log).not.toHaveBeenCalled()
  })

  it('still invalidates published content and announces its deletion when telemetry is unavailable', async () => {
    const { run, log, invalidate, events } = await setup()
    log.mockRejectedValue(new Error('Audit unavailable'))
    await expect(run()).resolves.toEqual({ success: true })
    expect(invalidate).toHaveBeenCalledWith('tenant-1')
    expect(events.recorded).toEqual([
      expect.objectContaining({ type: 'ARTICLE_DELETED', subjectId: 'article-1', clientSiteId: 'tenant-1' }),
    ])
    expect(events.fanOutEvents).toHaveBeenCalledWith(['evt_1'])
  })

  it('announces the end of a scheduled draft without its unpublished slug, and stays quiet about other drafts', async () => {
    const scheduled = await setup()
    scheduled.remove.mockResolvedValue({
      id: 'article-1',
      clientSiteId: 'tenant-1',
      slug: 'secret-plan',
      status: 'draft',
      releaseAt: new Date('2026-12-01T08:00:00Z'),
      releaseHold: null,
    })
    await scheduled.run()
    expect(scheduled.events.recorded).toEqual([
      expect.objectContaining({
        type: 'ARTICLE_DELETED',
        data: { article: expect.objectContaining({ id: 'article-1', slug: null, status: 'draft' }) },
      }),
    ])

    const plain = await setup()
    plain.remove.mockResolvedValue({ id: 'article-1', clientSiteId: 'tenant-1', status: 'draft', releaseAt: null })
    await plain.run()
    expect(plain.events.recorded).toEqual([])
  })
})
