/** Reads the plan column for the tenant a guard already authorized; the session's plan is a per-request copy of it. */
export const requirePaidPlan = async (clientSiteId: string, message: string) => {
  const site = await prisma.clientSite.findUnique({
    where: { id: clientSiteId },
    select: { plan: true },
  })

  if (!site) throw createError({ statusCode: 404, message, data: { code: 'NOT_FOUND' } })
  if (!isPaidPlan(site.plan)) throw createError({ statusCode: 403, message, data: { code: 'PAID_PLAN_REQUIRED' } })

  return site
}
