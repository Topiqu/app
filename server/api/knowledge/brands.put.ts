import { z } from 'zod'

const InputSchema = z.object({ brands: z.array(z.string().max(200)).max(20) })

export default defineEventHandler(async (event) => {
  const { clientSiteId, db } = await requireKnowledgeAccess(event)
  const { brands } = await readValidatedBody(event, InputSchema.parse)
  const site = await db.clientSite.findUnique({ where: { id: clientSiteId }, select: { plan: true } })
  if (!backlinkAllowance(site?.plan).kinds.includes('RESELLER'))
    throw createError({
      statusCode: 403,
      statusMessage: 'Brand search requires the Pro plan',
      data: { code: 'PLAN_UPGRADE_REQUIRED' },
    })
  const ownBrands = ownBrandsOf(brands)
  await db.clientSite.update({ where: { id: clientSiteId }, data: { ownBrands } })
  return { brands: ownBrands }
})
