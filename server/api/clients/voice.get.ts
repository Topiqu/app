/** The session's own blog, never a route parameter: the samples are that publisher's text. */
export default defineEventHandler(async (event) => {
  const { user, db } = await requireDb(event, { clientSite: true })
  await requireTenantScope(event, 'TENANT_SETTINGS', user.clientSiteId)
  const site = await db.clientSite.findUnique({
    where: { id: user.clientSiteId! },
    select: { voiceProfile: true },
  })
  // `edited` with no profile: the owner removed every passage and may still ask for a new reading.
  return {
    profile: readVoiceProfile(site?.voiceProfile),
    edited: VoiceProfileSchema.safeParse(site?.voiceProfile).data?.edited ?? false,
  }
})
