// @vitest-environment node
import argon from 'argon2'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ScureBase32Plugin, generateSecret, generateSync } from 'otplib'

import { BIO_MAX_LENGTH } from '../../../shared/utils/profile'
import { signTotpSetup } from '../../../server/utils/totpChallenge'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

mockNuxtImport('useRuntimeConfig', () => () => ({ auth: { secret: 'test-secret' } }))

const code = (secret: string) => generateSync({ secret: new ScureBase32Plugin().decode(secret) })

describe.skipIf(!databaseEnabled)('user profile PATCH on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let member: string
  let other: string

  const patch = async (id: string, body: Record<string, unknown>) =>
    callRoute('users/[id]/index.patch.ts', {
      method: 'PATCH',
      user: await fixtures.signIn(member, tenant),
      params: { id },
      body,
    })
  const row = (id: string) =>
    db.user.findUniqueOrThrow({ where: { id }, select: { role: true, email: true, bio: true } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'shared/siteSchemas',
      'shared/utils/profile',
      'server/utils/userLog',
      'server/utils/totp',
      'server/utils/totpChallenge',
    )
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('invalidateAuthor', async () => undefined)
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    member = await fixtures.user()
    other = await fixtures.user()
    await fixtures.member(tenant, member, 'MEMBER', ['ARTICLE_WRITE'])
    await db.user.update({ where: { id: member }, data: { password: await argon.hash('current password') } })
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('refuses another user’s profile', async () => {
    await expect(patch(other, { bio: 'Hijacked' })).rejects.toMatchObject({ statusCode: 403 })
    expect((await row(other)).bio).not.toBe('Hijacked')
  })

  it('refuses a self-service role, email or tenant change', async () => {
    const foreign = await fixtures.tenant()
    const before = await row(member)
    for (const body of [{ role: 'superadmin' }, { email: 'taken@example.test' }, { clientSiteId: foreign }])
      await expect(patch(member, body)).rejects.toMatchObject({ statusCode: 403 })
    expect(await row(member)).toEqual(before)
  })

  it('needs the current password to set a new one', async () => {
    await expect(patch(member, { password: 'new password', oldPass: 'wrong password' })).rejects.toMatchObject({
      statusCode: 403,
    })
    const { password } = await db.user.findUniqueOrThrow({ where: { id: member }, select: { password: true } })
    expect(await argon.verify(password!, 'current password')).toBe(true)
  })

  it('answers 400 for a content-only language or an over-long bio, not a database error', async () => {
    await expect(patch(member, { language: 'es' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(patch(member, { bio: 'x'.repeat(BIO_MAX_LENGTH + 1) })).rejects.toMatchObject({ statusCode: 400 })
    await patch(member, { language: 'de', bio: 'x'.repeat(BIO_MAX_LENGTH) })
    expect((await row(member)).bio).toHaveLength(BIO_MAX_LENGTH)
  })

  describe('two-factor sign-in', () => {
    const totp = (userId: string, body: Record<string, unknown>, actor = userId) =>
      fixtures
        .signIn(actor)
        .then((user) => callRoute('users/[id]/index.patch.ts', { method: 'PATCH', user, params: { id: userId }, body }))
    const stored = async (id: string) =>
      (await db.user.findUniqueOrThrow({ where: { id }, select: { totpSecret: true } })).totpSecret

    it('stores no secret until the first code from it checks out', async () => {
      const id = await fixtures.user()
      await expect(totp(id, { totpAction: 'enable' })).resolves.toMatchObject({ totpSetup: expect.any(String) })
      expect(await stored(id)).toBeNull()

      const secret = generateSecret()
      const totpSetup = signTotpSetup(id, secret)
      await expect(totp(id, { totpSetup, totpCode: '000000' })).rejects.toMatchObject({ statusCode: 403 })
      expect(await stored(id)).toBeNull()
      await expect(totp(id, { totpSetup, totpCode: code(secret) })).resolves.toEqual({ verified: true })
      expect(await stored(id)).toBe(secret)
    })

    it('never swaps out an authenticator confirmed in the meantime, nor accepts another account’s setup', async () => {
      const id = await fixtures.user()
      const pending = generateSecret()
      const totpSetup = signTotpSetup(id, pending)
      const confirmed = generateSecret()
      await db.user.update({ where: { id }, data: { totpSecret: confirmed } })
      await expect(totp(id, { totpSetup, totpCode: code(pending) })).rejects.toMatchObject({ statusCode: 409 })
      await expect(totp(id, { totpAction: 'enable' })).rejects.toMatchObject({ statusCode: 409 })
      expect(await stored(id)).toBe(confirmed)

      const other = await fixtures.user()
      await expect(totp(other, { totpSetup, totpCode: code(pending) })).rejects.toMatchObject({ statusCode: 401 })
      expect(await stored(other)).toBeNull()
    })

    it('switches 2FA off only with the current code, or for a superadmin recovering the account', async () => {
      const id = await fixtures.user()
      const secret = generateSecret()
      await db.user.update({ where: { id }, data: { totpSecret: secret } })
      await expect(totp(id, { totpAction: 'disable' })).rejects.toMatchObject({ statusCode: 403 })
      await expect(totp(id, { totpAction: 'disable' }, member)).rejects.toMatchObject({ statusCode: 403 })
      expect(await stored(id)).toBe(secret)

      await expect(totp(id, { totpAction: 'disable' }, await fixtures.user({ role: 'superadmin' }))).resolves.toEqual({
        verified: false,
      })
      expect(await stored(id)).toBeNull()
    })
  })

  it('lets a password-less account set a password only within minutes of signing in', async () => {
    const id = await fixtures.user()
    const user = await fixtures.signIn(id)
    await db.session.update({ where: { id: user.sessionId }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } })
    const change = () =>
      callRoute('users/[id]/index.patch.ts', {
        method: 'PATCH',
        user,
        params: { id },
        body: { password: 'new password' },
      })
    await expect(change()).rejects.toMatchObject({ statusCode: 403, message: 'common.errors.reauthRequired' })
    expect((await db.user.findUniqueOrThrow({ where: { id }, select: { password: true } })).password).toBeNull()

    await db.session.update({ where: { id: user.sessionId }, data: { createdAt: new Date() } })
    await change()
    const { password } = await db.user.findUniqueOrThrow({ where: { id }, select: { password: true } })
    expect(await argon.verify(password!, 'new password')).toBe(true)
  })
})
