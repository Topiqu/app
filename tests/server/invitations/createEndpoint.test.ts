import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TENANT_SCOPES } from '../../../server/utils/tenantMembership'

afterEach(() => vi.unstubAllGlobals())
beforeEach(() => vi.resetModules())

const reachedDatabase = new Error('reached the database')

const setup = async (scopes: string[], caller: { role: string; scopes: string[] }) => {
  const transaction = vi.fn().mockRejectedValue(reachedDatabase)
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('TENANT_SCOPES', TENANT_SCOPES)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireTenantScope', async () => ({
    user: { id: 'member-user' },
    membership: { id: 'member-1', clientSiteId: 'tenant-1', ...caller },
  }))
  vi.stubGlobal('readValidatedBody', async (_event: unknown, parse: (value: unknown) => unknown) =>
    parse({ email: 'new@example.com', scopes }),
  )
  vi.stubGlobal('invitationEmail', (email: string) => email)
  vi.stubGlobal('invitationToken', () => 'token')
  vi.stubGlobal('prisma', { $transaction: transaction })
  const handler = (await import('../../../server/api/tenant/invitations.post')).default
  return { run: () => handler({} as never), transaction }
}

describe('tenant invitation scopes', () => {
  it('stops a member from inviting someone with a permission they do not hold', async () => {
    const { run, transaction } = await setup(['ARTICLE_WRITE', 'BILLING_CHANGE'], {
      role: 'MEMBER',
      scopes: ['MEMBER_CONTROL', 'ARTICLE_WRITE'],
    })
    await expect(run()).rejects.toMatchObject({ statusCode: 403 })
    expect(transaction).not.toHaveBeenCalled()
  })

  it('lets a member pass on the permissions they hold', async () => {
    const { run } = await setup(['ARTICLE_WRITE'], { role: 'MEMBER', scopes: ['MEMBER_CONTROL', 'ARTICLE_WRITE'] })
    await expect(run()).rejects.toBe(reachedDatabase)
  })

  it('lets the owner invite with any permission', async () => {
    const { run } = await setup([...TENANT_SCOPES], { role: 'OWNER', scopes: [] })
    await expect(run()).rejects.toBe(reachedDatabase)
  })
})
