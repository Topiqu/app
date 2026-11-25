export default defineEventHandler(async (event) => {
  const { user, membership } = await requireTenantScope(event, 'BILLING_CHANGE')
  if (!membership.clientSiteId)
    throw createError({ statusCode: 403, message: 'No client site associated', data: { code: 'NO_TENANT' } })

  const db = await getEnhancedPrisma(user)
  const site = await db.clientSite.findUnique({
    where: { id: membership.clientSiteId },
    select: TRIAL_SELECT,
  })

  if (!site) throw createError({ statusCode: 404, message: 'Client site not found', data: { code: 'NOT_FOUND' } })

  if (site.trialAcknowledgedAt) return { success: true }
  if (!trialExpired(site))
    throw createError({ statusCode: 409, message: 'No expired trial to end', data: { code: 'TRIAL_NOT_EXPIRED' } })

  // The cron normally gets here first; this is the "continue free" button, which also has to work
  // the moment the trial lapses. Plan and features go through the system-scoped downgrade because
  // a tenant may not grant itself features.
  if (site.plan !== 'BASIC') await downgradeExpiredTrial(site.id, site)

  // Acknowledgement is not a payment. Keeping it separate preserves billing history and prevents
  // a manually provisioned paid plan from being inferred as a trial merely because Stripe is absent.
  await prisma.clientSite.update({
    where: { id: site.id },
    data: { trialAcknowledgedAt: new Date() },
  })

  return { success: true }
})
