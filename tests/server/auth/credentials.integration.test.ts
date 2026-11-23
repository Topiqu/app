// @vitest-environment node
import argon from 'argon2'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

mockNuxtImport('useRuntimeConfig', () => () => ({ auth: { secret: 'synthetic-secret-for-totp-challenges' } }))

describe.skipIf(!databaseEnabled)('credential sign-in on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const password = 'correct horse battery staple'
  const emails = new Map<string, string>()
  const limit = vi.fn(async () => ({ allowed: true }))
  const logFailure = vi.fn(async () => undefined)

  const account = async (data: { emailVerified?: boolean; deletedAt?: Date; totpSecret?: string } = {}) => {
    const id = await fixtures.user()
    await db.user.update({
      where: { id },
      data: { password: await argon.hash(password), emailVerified: true, ...data },
    })
    const { email } = await db.user.findUniqueOrThrow({ where: { id } })
    emails.set(id, email)
    return id
  }

  const preflight = (id: string, attempt = password) =>
    callRoute('users/totp.post.ts', { body: { email: ` ${emails.get(id)!.toUpperCase()} `, password: attempt } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/authLogin',
      'server/utils/accountDeletion',
      'server/utils/totpChallenge',
      'shared/utils/auth',
    )
    vi.stubGlobal('checkLoginRateLimit', limit)
    vi.stubGlobal('logLoginFailure', logFailure)
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  describe('pre-flight', () => {
    it('signs a verified account in and asks for a second factor only when one is set', async () => {
      expect(await preflight(await account())).toMatchObject({ requiresTotp: false, challenge: null })
      expect(await preflight(await account({ totpSecret: 'JBSWY3DPEHPK3PXP' }))).toMatchObject({
        requiresTotp: true,
        challenge: expect.any(String),
      })
    })

    it('reveals an unverified email only to someone who knows the password', async () => {
      const unverified = await account({ emailVerified: false })
      await expect(preflight(unverified, 'wrong password')).rejects.toMatchObject({ statusCode: 401 })
      await expect(preflight(unverified)).rejects.toMatchObject({
        statusCode: 403,
        data: { code: 'email_not_verified' },
      })
    })

    it('treats a deactivated account like an unknown one', async () => {
      await expect(preflight(await account({ deletedAt: new Date() }))).rejects.toMatchObject({ statusCode: 401 })
    })

    it('logs a failed attempt and stops a limited caller before the password is checked', async () => {
      const id = await account()
      const email = emails.get(id)!
      logFailure.mockClear()
      await expect(preflight(id, 'wrong password')).rejects.toMatchObject({ statusCode: 401 })
      expect(logFailure).toHaveBeenCalledWith(expect.anything(), email, expect.any(String), 'preflight')

      limit.mockResolvedValueOnce({ allowed: false })
      await expect(preflight(id)).rejects.toMatchObject({ statusCode: 429 })
      expect(logFailure).toHaveBeenLastCalledWith(expect.anything(), email, 'rate_limited', 'preflight')
      expect(limit).toHaveBeenLastCalledWith(expect.anything(), email, 'preflight')
    })
  })

  describe('account security view', () => {
    it('reports 2FA and password state without the secrets themselves', async () => {
      const id = await account({ totpSecret: 'JBSWY3DPEHPK3PXP' })
      const view = await callRoute('users/[id]/account.get.ts', {
        user: await fixtures.signIn(id),
        params: { id },
      })
      expect(view).toMatchObject({ totpEnabled: true, hasPassword: true })
      expect(JSON.stringify(view)).not.toContain('JBSWY3DPEHPK3PXP')
      expect(JSON.stringify(view)).not.toContain('$argon2')
    })

    it('refuses another user’s account view', async () => {
      const [mine, theirs] = [await account(), await account()]
      await expect(
        callRoute('users/[id]/account.get.ts', { user: await fixtures.signIn(mine), params: { id: theirs } }),
      ).rejects.toMatchObject({ statusCode: 403 })
    })
  })
})
