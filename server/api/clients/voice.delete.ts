import { DbNull } from '@zenstackhq/orm'

/** Back to automatic: the next article reads the website again. */
export default defineEventHandler(async (event) => {
  const { user, db } = await requireDb(event, { clientSite: true })
  await requireTenantScope(event, 'TENANT_SETTINGS', user.clientSiteId)
  const clientSiteId = user.clientSiteId!
  await db.clientSite.update({
    where: { id: clientSiteId },
    data: { voiceProfile: DbNull, voiceProfileAt: null },
    select: { id: true },
  })
  await logAction({ action: 'VOICE_PROFILE_RESET', userId: user.id, clientSiteId })
  return { profile: null, edited: false }
})
