import { VoiceProfileSchema } from '~~/shared/utils/voiceProfile'

const Body = VoiceProfileSchema.pick({ samples: true, address: true, register: true })

/**
 * The owner's version of the profile: passages removed or rewritten, the form of address corrected.
 * It is marked `edited`, so reading the website again never replaces it. Coinages survive only in
 * the passages that remain.
 */
export default defineEventHandler(async (event) => {
  const { user, db } = await requireDb(event, { clientSite: true })
  await requireTenantScope(event, 'TENANT_SETTINGS', user.clientSiteId)
  const clientSiteId = user.clientSiteId!
  const body = await readValidatedBody(event, Body.parse)

  const site = await db.clientSite.findUnique({ where: { id: clientSiteId }, select: { voiceProfile: true } })
  const stored = VoiceProfileSchema.safeParse(site?.voiceProfile)
  const kept = body.samples.map((sample) => sample.text.toLocaleLowerCase()).join(' ')
  const profile = VoiceProfileSchema.parse({
    ...body,
    speaker: stored.success ? stored.data.speaker : null,
    ownWords: stored.success ? stored.data.ownWords.filter((word) => kept.includes(word.toLocaleLowerCase())) : [],
    edited: true,
  })
  await db.clientSite.update({
    where: { id: clientSiteId },
    data: { voiceProfile: toDatabaseJson(profile) },
    select: { id: true },
  })
  await logAction({
    action: 'VOICE_PROFILE_EDITED',
    userId: user.id,
    clientSiteId,
    metadata: { samples: profile.samples.length, address: profile.address, register: profile.register },
  })
  return { profile: profile.samples.length ? profile : null, edited: true }
})
