import type { H3Event } from 'h3'

export const requireShopifyAccess = async (
  event: H3Event,
  scope: 'INTEGRATION_CONTROL' | 'ARTICLE_WRITE' | 'ARTICLE_PUBLISH' = 'INTEGRATION_CONTROL',
  { requirePlan = true } = {},
) => {
  const user = await requireUser(event, { role: ['admin', 'superadmin'], clientSite: true })
  await requireTenantScope(event, scope, user.clientSiteId)
  const db = await getEnhancedPrisma(user)
  const site = await db.clientSite.findUnique({
    where: { id: user.clientSiteId! },
    select: { id: true, plan: true, publishToShopify: true },
  })
  if (!site || (requirePlan && !shopifyEligible(site.plan)))
    throw createError({
      statusCode: 403,
      message: 'Shopify requires Pro or Premium',
      data: { code: 'PLAN_UPGRADE_REQUIRED' },
    })
  if (scope === 'ARTICLE_PUBLISH' && site.publishToShopify === false)
    throw createError({
      statusCode: 403,
      message: 'Shopify publication is disabled in project settings',
      data: { code: 'SHOPIFY_PUBLISH_DISABLED' },
    })
  return { user, db, site }
}
