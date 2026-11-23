import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

const stub = (series: Record<string, unknown>, tx?: Record<string, unknown>) => {
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('useServerI18n', async () => ({ translate: (key: string) => key }))
  vi.stubGlobal('getRouterParam', () => 'series-1')
  vi.stubGlobal('getIp', () => '127.0.0.1')
  vi.stubGlobal('createError', (input: { statusCode: number }) => Object.assign(new Error('failed'), input))
  vi.stubGlobal('requireTenantScope', async () => ({ user: { id: 'admin', clientSiteId: 'site-1' } }))
  vi.stubGlobal('invalidateFeed', vi.fn())
  vi.stubGlobal('logAction', vi.fn())
  vi.stubGlobal('readValidatedBody', async (_event: unknown, parse: (body: unknown) => unknown) =>
    parse({ name: ' Nový název ', description: null }),
  )
  vi.stubGlobal('getEnhancedPrisma', async () => ({
    articleSeries: series,
    $transaction: (run: (client: unknown) => unknown) => run(tx),
  }))
}

describe('PATCH /api/series/:id', () => {
  const patch = () => import('../../server/api/series/[id].patch').then(({ default: run }) => run({} as never))

  it('saves a trimmed name and a cleared description', async () => {
    const update = vi.fn().mockResolvedValue({ id: 'series-1' })
    stub({ findFirst: vi.fn().mockResolvedValueOnce({ id: 'series-1' }).mockResolvedValueOnce(null), update })

    await patch()
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'series-1' }, data: { name: 'Nový název', description: null } }),
    )
  })

  it('refuses a name another series of the tenant already uses', async () => {
    const update = vi.fn()
    stub({ findFirst: vi.fn().mockResolvedValue({ id: 'other' }), update })

    await expect(patch()).rejects.toMatchObject({ statusCode: 409 })
    expect(update).not.toHaveBeenCalled()
  })
})
