import { describe, expect, it } from 'vitest'

import { hasArticleAdminAccess, sessionTenantId } from '../../../server/utils/articleViewerAccess'

describe('article viewer tenant access', () => {
  it('treats an admin from another tenant as a public reader', () => {
    const viewer = { role: 'admin', clientSiteId: 'tenant-a' }

    expect(sessionTenantId(viewer)).toBe('tenant-a')
    expect(hasArticleAdminAccess(viewer, 'tenant-b')).toBe(false)
  })

  it('grants admin fields inside the active tenant', () => {
    expect(hasArticleAdminAccess({ role: 'admin', clientSiteId: 'tenant-a' }, 'tenant-a')).toBe(true)
  })

  it('does not grant private editor fields to a client who can only review submitted revisions', () => {
    expect(
      hasArticleAdminAccess({ role: 'admin', clientSiteId: 'tenant-a', scopes: ['ARTICLE_REVIEW'] }, 'tenant-a'),
    ).toBe(false)
    expect(
      hasArticleAdminAccess(
        { role: 'admin', clientSiteId: 'tenant-a', scopes: ['ARTICLE_REVIEW', 'ARTICLE_WRITE'] },
        'tenant-a',
      ),
    ).toBe(true)
  })

  it('keeps superadmin access cross-tenant', () => {
    expect(hasArticleAdminAccess({ role: 'superadmin', clientSiteId: 'tenant-a' }, 'tenant-b')).toBe(true)
  })

  it('does not infer a tenant from a public reader session', () => {
    expect(sessionTenantId({ role: 'user', clientSiteId: 'tenant-a' })).toBeUndefined()
  })
})
