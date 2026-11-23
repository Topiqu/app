// @vitest-environment node
import argon from 'argon2'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ScureBase32Plugin, generateSecret, generateSync } from 'otplib'

import { createFixtures, databaseEnabled, stubModules, stubServerRuntime, testDb } from '../../helpers/routeHarness'

/** The Better Auth credentials endpoint itself: every check has to pass before a session row exists. */
describe.skipIf(!databaseEnabled)('credential sign-in endpoint on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const password = 'correct horse battery staple'
  const limit = vi.fn(async () => ({ allowed: true }))
  const totpSecret = generateSecret()
  let api: { signInCredentials: (input: unknown) => Promise<Response> }

  const account = async (data: { emailVerified?: boolean; deletedAt?: Date; totpSecret?: string } = {}) => {
    const id = await fixtures.user()
    await db.user.update({
      where: { id },
      data: { password: await argon.hash(password), emailVerified: true, ...data },
    })
    return db.user.findUniqueOrThrow({ where: { id }, select: { id: true, email: true } })
  }
  const signIn = async (email: string, body: { password?: string; totp?: string } = {}) => {
    const response = await api.signInCredentials({
      body: { email, password, ...body },
      headers: new Headers({ origin: 'http://localhost:3000', 'x-forwarded-for': '198.51.100.9' }),
      asResponse: true,
    })
    const { code } = await response
      .clone()
      .json()
      .catch(() => ({}))
    return { status: response.status, code }
  }
  const sessions = (userId: string) => db.session.count({ where: { userId } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/ip',
      'server/utils/authCookie',
      'server/utils/authTransfer',
      'server/utils/authErrorLogger',
      'server/utils/authHost',
      'server/utils/authLogin',
      'server/utils/accountDeletion',
      'server/utils/disposableEmails',
      'server/utils/totp',
      'shared/utils/auth',
    )
    vi.stubGlobal('checkLoginRateLimit', limit)
    vi.stubGlobal('logLoginFailure', async () => undefined)
    vi.stubGlobal('logLoginSuccess', async () => undefined)
    vi.stubGlobal('resolveGeo', async () => ({ city: null, region: null, country: null }))
    api = (await import('../../../server/utils/auth')).auth.api as never
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('opens no session without the second factor, and one with it', async () => {
    const user = await account({ totpSecret })
    expect(await signIn(user.email)).toEqual({ status: 401, code: 'invalid_credentials' })
    expect(await signIn(user.email, { totp: '000000' })).toMatchObject({ status: 401 })
    expect(await sessions(user.id)).toBe(0)

    const totp = generateSync({ secret: new ScureBase32Plugin().decode(totpSecret) })
    expect(await signIn(user.email, { totp })).toMatchObject({ status: 200 })
    expect(await sessions(user.id)).toBe(1)
  })

  it('opens no session for an unverified, deactivated or wrongly guessed account', async () => {
    const unverified = await account({ emailVerified: false })
    expect(await signIn(unverified.email)).toEqual({ status: 403, code: 'email_not_verified' })
    expect(await signIn(unverified.email, { password: 'wrong' })).toEqual({ status: 401, code: 'invalid_credentials' })

    const deactivated = await account({ deletedAt: new Date() })
    expect(await signIn(deactivated.email)).toMatchObject({ status: 401 })

    const verified = await account()
    expect(await signIn(verified.email, { password: 'wrong' })).toMatchObject({ status: 401 })
    for (const { id } of [unverified, deactivated, verified]) expect(await sessions(id)).toBe(0)
  })

  it('refuses a limited caller before checking the password', async () => {
    const user = await account()
    limit.mockResolvedValueOnce({ allowed: false })
    expect(await signIn(user.email)).toEqual({ status: 429, code: 'rate_limited' })
    expect(await sessions(user.id)).toBe(0)
  })
})
