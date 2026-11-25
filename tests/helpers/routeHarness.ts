import * as h3 from 'h3'
import { vi } from 'vitest'
import { Socket } from 'node:net'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PolicyPlugin } from '@zenstackhq/plugin-policy'
import { IncomingMessage, ServerResponse } from 'node:http'

import type { ClientPlan, TenantRole, TenantScope } from '../../generated/zenstack/models'

import { createDatabaseClient } from '../../server/utils/database'

const url = process.env.TEST_DATABASE_URL
export const databaseEnabled = !!url && /test/i.test(new URL(url).pathname) && url !== process.env.DATABASE_URL
export const testDb = databaseEnabled ? createDatabaseClient(url!) : null
type Db = NonNullable<typeof testDb>

const stubExports = (exports: Record<string, unknown>) => {
  for (const [name, value] of Object.entries(exports)) vi.stubGlobal(name, value)
}

/**
 * What Nitro auto-imports for a route: h3, the database client and the real session, tenant and
 * policy guards. Only the cookie lookup is replaced: a call's `user` is the signed-in session.
 */
export const stubServerRuntime = async () => {
  stubExports(Object.fromEntries(Object.entries(h3).filter(([, value]) => typeof value === 'function')))
  // Routes get the app client, which hashes passwords and counts article words; fixtures write raw rows.
  stubExports(await import('../../server/utils/metrics'))
  // The module builds its own singleton on import; point it at the test database too.
  vi.stubGlobal('createDatabaseClient', () => testDb)
  vi.stubGlobal('prisma', testDb!.$use((await import('../../server/utils/prisma')).appMutationPlugin))
  vi.stubGlobal('getSessionUser', async (event: h3.H3Event) => event.context.authUser ?? null)
  vi.stubGlobal('useServerI18n', async () => ({ translate: (key: string) => key, locale: 'en' }))
  vi.stubGlobal('logAction', async () => undefined)
  vi.stubGlobal('getIp', () => '203.0.113.1')
  stubExports(await import('../../shared/utils/preferences'))
  stubExports(await import('../../server/utils/teamSeats'))
  stubExports(await import('../../server/utils/requireUser'))
  stubExports(await import('../../server/utils/tenantMembership'))
  stubExports(await import('../../server/utils/requirePaidPlan'))
  stubExports(await import('../../server/utils/errorMessage'))
  // Binds the policy client to the stubbed `prisma` above.
  stubExports(await import('../../server/utils/zenstack'))
  stubExports(await import('../../server/utils/session'))
}

/** Auto-imports a route needs beyond the runtime, by repo path: `stubModules('server/utils/listQuery')`. */
export const stubModules = async (...paths: string[]) => {
  for (const path of paths) stubExports(await import(/* @vite-ignore */ resolve(process.cwd(), path)))
}

export const asUser = (user?: SessionUser | null) =>
  testDb!.$use(new PolicyPlugin({ dangerouslyAllowRawSql: true })).$setAuth(user ?? undefined)

export type RouteCall = {
  user?: SessionUser | null
  params?: Record<string, string>
  query?: Record<string, string>
  body?: unknown
  method?: string
  headers?: Record<string, string>
}

/** Runs `server/api/<file>` on a real h3 event; pass `event` to read its response headers afterwards. */
export const callRoute = async <T = any>(file: string, call: RouteCall | h3.H3Event = {}): Promise<T> => {
  const event = call instanceof h3.H3Event ? call : routeEvent(call)
  const { default: handler } = await import(/* @vite-ignore */ resolve(process.cwd(), 'server/api', file))
  return handler(event)
}

export const routeEvent = (call: RouteCall = {}) => {
  const req = new IncomingMessage(new Socket())
  req.method = call.method ?? (call.body === undefined ? 'GET' : 'POST')
  req.url = `/api/test${call.query ? `?${new URLSearchParams(call.query)}` : ''}`
  req.headers = {
    host: 'app.topiqu.test',
    ...(call.body === undefined ? {} : { 'content-type': 'application/json' }),
    ...call.headers,
  }
  if (call.body !== undefined) Object.assign(req, { body: JSON.stringify(call.body) })
  const event = h3.createEvent(req, new ServerResponse(req))
  event.context.params = call.params ?? {}
  event.context.authUser = call.user ?? null
  return event
}

/** Rows a test creates, removed in reverse with `cleanup`. Tenants cascade to their content. */
export const createFixtures = (db: Db = testDb!) => {
  const tenants: string[] = []
  const users: string[] = []
  const tag = randomUUID().slice(0, 8)

  const user = async (data: { role?: 'reader' | 'admin' | 'superadmin' } = {}) => {
    const id = randomUUID()
    await db.user.create({ data: { id, username: `u-${tag}-${users.length}`, email: `${id}@example.test`, ...data } })
    users.push(id)
    return id
  }

  const tenant = async (data: { plan?: ClientPlan } = {}) => {
    const id = randomUUID()
    await db.clientSite.create({
      data: { id, name: `t-${tag}-${tenants.length}`, domain: `t-${tag}-${tenants.length}.test`, ...data },
    })
    tenants.push(id)
    return id
  }

  const member = (clientSiteId: string, userId: string, role: TenantRole = 'MEMBER', scopes: TenantScope[] = []) =>
    db.tenantMembership.create({ data: { clientSiteId, userId, role, scopes } })

  /** A session as `customSession` derives it: role, plan and scopes come from its active tenant. */
  const signIn = async (userId: string, clientSiteId: string | null = null) => {
    const row = await db.user.findUniqueOrThrow({ where: { id: userId } })
    const session = await db.session.create({
      data: { userId, token: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000), clientSiteId },
    })
    return toSessionUser({ id: row.id, name: row.username, email: row.email, role: row.role }, session)
  }

  /** A tenant the code under test created, so `cleanup` removes it too. */
  const adoptTenant = (id: string) => tenants.push(id)

  const cleanup = async () => {
    // The credit ledger is immutable, so a tenant with an entry stays in the disposable database.
    // A blog's own credit wallet shares its id and restricts deleting the blog.
    const ledger = await db.articleCreditLedgerEntry.findMany({
      where: { OR: [{ accountId: { in: tenants } }, { clientSiteId: { in: tenants } }] },
      select: { accountId: true, clientSiteId: true },
    })
    const kept = new Set(ledger.flatMap((entry) => [entry.accountId, entry.clientSiteId]))
    const own = { in: tenants.filter((id) => !kept.has(id)) }
    await db.user.deleteMany({ where: { role: 'ai', clientSiteId: own } })
    await db.articleCreditOperation.deleteMany({ where: { OR: [{ accountId: own }, { clientSiteId: own }] } })
    await db.articleCreditGrant.deleteMany({ where: { accountId: own } })
    await db.articleCreditWallet.deleteMany({ where: { id: own } })
    await db.clientSite.deleteMany({ where: { id: own } })
    await db.user.deleteMany({ where: { id: { in: users } } })
  }

  return { tag, user, tenant, member, signIn, adoptTenant, cleanup }
}
