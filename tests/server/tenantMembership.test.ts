import { describe, expect, it, vi } from 'vitest'

import { resolveAuthRedirect } from '../../app/utils/authRedirect'
import { hasTenantScope, TENANT_SCOPES } from '../../server/utils/tenantMembership'
import {
  invitationEmail,
  invitationToken,
  invitationTokenHash,
  invitationUrl,
} from '../../server/utils/tenantInvitation'

describe('tenant invitations', () => {
  it('generates a locale-prefixed URL that works on a cold page load', () => {
    vi.stubGlobal('getRequestURL', () => new URL('https://tenant.topiqu.com/api/tenant/invitations'))
    expect(invitationUrl({} as never, 'raw-token', 'cs')).toBe('https://tenant.topiqu.com/cs/invitation/raw-token')
  })

  it('normalizes invited email addresses', () => {
    expect(invitationEmail('  Member@Example.COM ')).toBe('member@example.com')
  })

  it('creates high-entropy tokens and stores only deterministic hashes', () => {
    const first = invitationToken()
    const second = invitationToken()
    expect(first).not.toBe(second)
    expect(first.length).toBeGreaterThanOrEqual(40)
    expect(invitationTokenHash(first)).toMatch(/^[a-f0-9]{64}$/)
    expect(invitationTokenHash(first)).toBe(invitationTokenHash(first))
    expect(invitationTokenHash(first)).not.toContain(first)
  })
})

describe('tenant authorization', () => {
  it('gives owners every scope without duplicating policy data', () => {
    expect(hasTenantScope({ role: 'OWNER', scopes: [] }, 'BILLING_CHANGE')).toBe(true)
  })

  it('limits members to explicitly granted scopes', () => {
    const member = { role: 'MEMBER' as const, scopes: ['ARTICLE_WRITE' as const] }
    expect(hasTenantScope(member, 'ARTICLE_WRITE')).toBe(true)
    expect(hasTenantScope(member, 'ARTICLE_WRITE_OTHERS')).toBe(false)
  })

  it('keeps the scope catalog unique', () => {
    expect(new Set(TENANT_SCOPES).size).toBe(TENANT_SCOPES.length)
  })
})

describe('invitation onboarding wiring', () => {
  it('uses the invitation as the OAuth callback instead of the sign-in page', () => {
    expect(
      resolveAuthRedirect('https://tenant.topiqu.com/en/autorizace?invitation=token', '/en/invitation/token'),
    ).toBe('https://tenant.topiqu.com/en/invitation/token')
  })
})
