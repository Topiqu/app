// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { TENANT_SCOPES } from '../../server/utils/tenantMembership'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
  type RouteCall,
} from '../helpers/routeHarness'

type Scope = (typeof TENANT_SCOPES)[number]
type Row =
  | 'article'
  | 'translation'
  | 'readyTranslation'
  | 'tag'
  | 'membership'
  | 'invitation'
  | 'emoji'
  | 'prompt'
  | 'comment'
  | 'draft'
  | 'tenant'
type Target = Row | 'random'
type Route = [file: string, scope: Scope, target: Target, call?: RouteCall & { message?: string }]

mockNuxtImport('useRuntimeConfig', () => () => ({ public: { baseDomain: 'topiqu.test' } }))

// Each route runs for a member holding every scope except the one under test.
const routes: Route[] = [
  ['tags/[id]/index.patch.ts', 'ARTICLE_WRITE', 'tag', { method: 'PATCH', body: { name: 'Renamed' } }],
  ['tags/[id]/index.delete.ts', 'ARTICLE_WRITE', 'tag', { method: 'DELETE' }],
  ['series/index.post.ts', 'ARTICLE_WRITE', 'random', { body: { title: 'Series' } }],
  ['series/index.get.ts', 'ARTICLE_WRITE', 'random'],
  ['series/articles.get.ts', 'ARTICLE_WRITE', 'random'],
  ['media/[id]/index.delete.ts', 'ARTICLE_WRITE', 'random', { method: 'DELETE' }],
  ['articles/[id]/index.delete.ts', 'ARTICLE_WRITE', 'article', { method: 'DELETE' }],
  [
    'articles/[id]/index.delete.ts',
    'ARTICLE_WRITE_OTHERS',
    'article',
    { method: 'DELETE', message: 'common.errors.articleEditForbidden' },
  ],
  ['articles/[id]/translate.post.ts', 'ARTICLE_WRITE', 'article', { body: { language: 'de' } }],
  ['articles/[id]/index.patch.ts', 'ARTICLE_PUBLISH', 'article', { method: 'PATCH', body: { status: 'published' } }],
  [
    'articles/[id]/approval/index.post.ts',
    'ARTICLE_REVIEW',
    'article',
    { body: { action: 'approve', editVersion: 0 } },
  ],
  ['articles/export-pdf.post.ts', 'ARTICLE_WRITE', 'random', { body: { ids: [randomUUID()] } }],
  ['articles/[id]/revisions/index.get.ts', 'ARTICLE_WRITE', 'article'],
  ['articles/[id]/revisions/[revisionId].get.ts', 'ARTICLE_WRITE', 'article', { params: { revisionId: randomUUID() } }],
  ['articles/[id]/images.get.ts', 'ARTICLE_WRITE', 'article'],
  ['articles/[id]/images.post.ts', 'ARTICLE_WRITE', 'article'],
  ['articles/[id]/images.post.ts', 'AI_USE', 'article'],
  [
    'articles/[id]/images.post.ts',
    'ARTICLE_WRITE_OTHERS',
    'article',
    { message: 'common.errors.articleEditForbidden' },
  ],
  [
    'translations/[id]/index.patch.ts',
    'ARTICLE_PUBLISH',
    'translation',
    { method: 'PATCH', body: { expectedUpdatedAt: null, title: 'Changed' } },
  ],
  [
    'translations/[id]/index.patch.ts',
    'ARTICLE_PUBLISH',
    'readyTranslation',
    { method: 'PATCH', body: { expectedUpdatedAt: null, status: 'PUBLISHED' } },
  ],
  [
    'translations/[id]/index.delete.ts',
    'ARTICLE_PUBLISH',
    'translation',
    { method: 'DELETE', body: { expectedUpdatedAt: null } },
  ],
  ['tenant/members/[id].patch.ts', 'MEMBER_CONTROL', 'membership', { method: 'PATCH', body: { scopes: [] } }],
  ['tenant/members/[id].delete.ts', 'MEMBER_CONTROL', 'membership', { method: 'DELETE' }],
  ['tenant/invitations.post.ts', 'MEMBER_CONTROL', 'random', { body: { email: 'new@example.test', scopes: [] } }],
  ['tenant/invitations/[id].delete.ts', 'MEMBER_CONTROL', 'invitation', { method: 'DELETE' }],
  ['tenant/invitations/[id]/resend.post.ts', 'MEMBER_CONTROL', 'invitation'],
  ['emojis/index.post.ts', 'TENANT_SETTINGS', 'random'],
  ['emojis/[id]/index.patch.ts', 'TENANT_SETTINGS', 'emoji', { method: 'PATCH', body: { shortcode: 'party' } }],
  ['emojis/[id]/index.delete.ts', 'TENANT_SETTINGS', 'emoji', { method: 'DELETE' }],
  ['admin/domain-verification/start.post.ts', 'TENANT_SETTINGS', 'tenant', { body: { domain: 'blog.example.com' } }],
  ['admin/domain-verification/check.post.ts', 'TENANT_SETTINGS', 'tenant', { body: { domain: 'blog.example.com' } }],
  ['clients/[id]/index.patch.ts', 'TENANT_SETTINGS', 'tenant', { method: 'PATCH', body: { name: 'Taken over' } }],
  ['clients/[id]/palette.post.ts', 'TENANT_SETTINGS', 'tenant'],
  ['clients/[id]/ai-avatar.delete.ts', 'TENANT_SETTINGS', 'tenant', { method: 'DELETE' }],
  ['widgets/index.put.ts', 'TENANT_SETTINGS', 'random', { method: 'PUT', body: { widgets: [] } }],
  ['widgets/preview.post.ts', 'TENANT_SETTINGS', 'random', { body: {} }],
  ['website-import/index.post.ts', 'TENANT_SETTINGS', 'random', { body: { url: 'https://example.com' } }],
  ['keyword-plan/index.patch.ts', 'TENANT_SETTINGS', 'random', { method: 'PATCH', body: {} }],
  ['drafts/index.get.ts', 'INTEGRATION_CONTROL', 'random'],
  ['drafts/[id]/approve.post.ts', 'INTEGRATION_CONTROL', 'draft'],
  ['drafts/[id]/reject.post.ts', 'INTEGRATION_CONTROL', 'draft', { body: { reason: 'no' } }],
  ['publish/[id].post.ts', 'INTEGRATION_CONTROL', 'draft'],
  ['publish/[id]/reconcile.post.ts', 'INTEGRATION_CONTROL', 'draft', { body: {} }],
  ['companies/my-company.post.ts', 'INTEGRATION_CONTROL', 'random', { body: { mode: 'manual' } }],
  ['search-console/index.delete.ts', 'INTEGRATION_CONTROL', 'random', { method: 'DELETE' }],
  ['search-console/autopilot.patch.ts', 'INTEGRATION_CONTROL', 'random', { method: 'PATCH', body: { enabled: true } }],
  ['stripe/portal.post.ts', 'BILLING_CHANGE', 'random', { body: { origin: 'https://example.com' } }],
  ['stripe/subscribe.post.ts', 'BILLING_CHANGE', 'random', { body: { plan: 'PRO', origin: 'https://example.com' } }],
  [
    'clients/[id]/features.patch.ts',
    'BILLING_CHANGE',
    'tenant',
    { method: 'PATCH', body: { code: 'AI', enabled: true } },
  ],
  ['clients/end-trial.post.ts', 'BILLING_CHANGE', 'random'],
  ['api-keys/index.post.ts', 'API_KEY_CONTROL', 'random', { body: { name: 'CI', scopes: ['READ'] } }],
  ['api-keys/[id].delete.ts', 'API_KEY_CONTROL', 'random', { method: 'DELETE' }],
  ['ai-visibility/prompts/[id].delete.ts', 'AI_USE', 'prompt', { method: 'DELETE' }],
  ['ai-visibility/prompts/index.post.ts', 'AI_USE', 'random', { body: { prompt: 'best coffee' } }],
  ['keyword-plan/[id].patch.ts', 'AI_USE', 'random', { method: 'PATCH', body: { status: 'PINNED' } }],
  ['backlinks/discover.post.ts', 'ANALYTICS_READ', 'random'],
  ['ai-visibility/domains.put.ts', 'ANALYTICS_READ', 'random', { method: 'PUT', body: { domains: [] } }],
  ['bans/[id]/index.post.ts', 'CONTENT_MODERATE', 'random', { body: { reason: 'Spam' } }],
  ['bans/[id]/index.delete.ts', 'CONTENT_MODERATE', 'random', { method: 'DELETE' }],
  ['comments/[id]/index.delete.ts', 'CONTENT_MODERATE', 'comment', { method: 'DELETE' }],
]

// Routes that address a row by id, once each: an owner holds every scope, so only tenant isolation remains.
const addressed = routes.filter(
  ([file, , target], index) =>
    target !== 'random' && file.includes('[id]') && routes.findIndex(([other]) => other === file) === index,
) as [file: string, scope: Scope, target: Row, call?: Route[3]][]

describe.skipIf(!databaseEnabled)('tenant scope matrix on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const lacking = new Map<Scope, string>()
  let tenant: string
  let otherTenant: string
  let owner: string
  let own: Record<Row, string>
  let foreign: Record<Row, string>
  let fingerprintSql: string

  /** Every row a tenant owns, directly or through its articles and LinkedIn companies, hashed. */
  const fingerprint = (clientSiteId: string) =>
    db.$queryRawUnsafe<{ name: string; hash: string }[]>(fingerprintSql, clientSiteId)

  /** One row of each kind a route can address by id; the article is the author's, the comment a colleague's. */
  const seed = async (clientSiteId: string, author: string): Promise<Record<Row, string>> => {
    const colleague = await fixtures.user()
    const article = randomUUID()
    await db.article.create({
      data: {
        id: article,
        clientSiteId,
        userId: author,
        language: 'en',
        slug: article,
        title: 'T',
        content: '<p>B</p>',
      },
    })
    const translation = await db.articleTranslation.create({
      data: { articleId: article, clientSiteId, language: 'fr', status: 'PUBLISHED', title: 'T', content: '<p>B</p>' },
    })
    const ready = await db.articleTranslation.create({
      data: { articleId: article, clientSiteId, language: 'de', status: 'READY', title: 'T', content: '<p>B</p>' },
    })
    const company = await db.linkedinCompany.create({
      data: {
        clientSiteId,
        name: 'Company',
        linkedinOrgId: `urn:li:person:${randomUUID()}`,
        type: 'personal',
        mode: 'FullAuto',
        accessToken: 'offline-token',
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
      },
    })
    const task = await db.contentTask.create({
      data: { companyId: company.id, topic: 'Topic', dueAt: new Date(), status: 'COMPLETED' },
    })
    const invitation = await db.tenantInvitation.create({
      data: {
        clientSiteId,
        email: 'invited@example.test',
        tokenHash: randomUUID(),
        scopes: [],
        invitedById: author,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    })
    return {
      tenant: clientSiteId,
      article,
      translation: translation.id,
      readyTranslation: ready.id,
      invitation: invitation.id,
      membership: (await fixtures.member(clientSiteId, colleague, 'MEMBER', ['ARTICLE_WRITE'])).id,
      tag: (await db.tag.create({ data: { clientSiteId, slug: `tag-${randomUUID()}`, name: 'Tag' } })).id,
      emoji: (
        await db.emoji.create({
          data: { clientSiteId, shortcode: 'kept', imageUrl: 'https://cdn.example.test/emoji.png' },
        })
      ).id,
      prompt: (await db.aiVisibilityPrompt.create({ data: { clientSiteId, text: 'best tea', language: 'en' } })).id,
      comment: (await db.comment.create({ data: { articleId: article, userId: colleague, content: 'Hi' } })).id,
      draft: (
        await db.draftPost.create({
          data: { taskId: task.id, text: 'Draft post.', score: 90, status: 'AWAITING_APPROVAL' },
        })
      ).id,
    }
  }

  const call = async (file: string, user: SessionUser, id: string, route: Route[3] = {}) => {
    const body =
      file === 'articles/[id]/index.patch.ts'
        ? { ...route.body, editVersion: (await db.article.findUniqueOrThrow({ where: { id } })).editVersion }
        : route.body
    return callRoute(file, { ...route, body, user, params: { id, ...route.params } })
  }

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/planFeatures',
      'server/utils/billingAccount',
      'server/utils/domainVerification',
      'server/utils/databaseError',
      'server/utils/articleWrite',
      'server/utils/articleApproval',
      'server/utils/articleDelete',
      'server/utils/apiEvents',
      'server/utils/aiUser',
      'server/utils/requireAiPlan',
      'server/utils/articleImagePick',
      'server/utils/linkedin/access',
      'server/utils/linkedin/api',
      'server/utils/linkedin/decision',
      'shared/utils/domain',
    )
    vi.stubGlobal('consumeRateLimit', async () => true)
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'CUSTOM' })
    owner = await fixtures.user()
    const otherOwner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(otherTenant, otherOwner, 'OWNER')
    for (const scope of TENANT_SCOPES) {
      const id = await fixtures.user()
      await fixtures.member(
        tenant,
        id,
        'MEMBER',
        TENANT_SCOPES.filter((held) => held !== scope),
      )
      lacking.set(scope, id)
    }
    own = await seed(tenant, owner)
    foreign = await seed(otherTenant, otherOwner)

    const tables = await db.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'clientSiteId' AND table_name <> 'Session'`
    // Rows that belong to a tenant through their article.
    const articleTables = await db.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'articleId' AND table_name NOT IN (
        SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'clientSiteId'
      )`
    fingerprintSql = [
      ...tables.map(
        ({ table_name: name }) =>
          `SELECT '${name}' AS name, md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) AS hash FROM "${name}" r WHERE r."clientSiteId" = $1`,
      ),
      ...articleTables.map(
        ({ table_name: name }) =>
          `SELECT '${name}', md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) FROM "${name}" r JOIN "Article" a ON a.id = r."articleId" WHERE a."clientSiteId" = $1`,
      ),
      `SELECT 'ContentTask', md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) FROM "ContentTask" r JOIN "LinkedinCompany" c ON c.id = r."companyId" WHERE c."clientSiteId" = $1`,
      `SELECT 'DraftPost', md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) FROM "DraftPost" r JOIN "ContentTask" k ON k.id = r."taskId" JOIN "LinkedinCompany" c ON c.id = k."companyId" WHERE c."clientSiteId" = $1`,
      `SELECT 'ClientSite', md5(r::text) FROM "ClientSite" r WHERE r.id = $1`,
    ].join(' UNION ALL ')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('covers every tenant scope', () => {
    expect(new Set(routes.map(([, scope]) => scope))).toEqual(new Set(TENANT_SCOPES))
  })

  it.each(routes)('%s is refused without %s', async (file, scope, target, route = {}) => {
    const user = await fixtures.signIn(lacking.get(scope)!, tenant)
    const before = await fingerprint(tenant)

    await expect(call(file, user, target === 'random' ? randomUUID() : own[target], route)).rejects.toMatchObject({
      statusCode: 403,
      message: route.message ?? `Missing tenant scope: ${scope}`,
    })
    expect(await fingerprint(tenant)).toEqual(before)
  })

  it.each(addressed)('%s leaves another tenant’s row alone', async (file, _scope, target, route = {}) => {
    const user = await fixtures.signIn(owner, tenant)
    const before = await fingerprint(otherTenant)

    const error = await call(file, user, foreign[target], route).then(
      () => null,
      (caught: { statusCode?: number }) => caught,
    )
    expect([403, 404]).toContain(error?.statusCode)
    expect(await fingerprint(otherTenant)).toEqual(before)
  })
})
