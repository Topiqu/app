import { voiceProfileFor } from '~~/server/utils/ai/voiceProfile'

/** What Topiqu's own writer knows about the publisher before it writes, for an agent that writes instead. */
export default defineEventHandler(async (event) => {
  const { key } = await requireApiKey(event, 'GENERATE')
  const user = await actAsApiKeyMember(event, key)
  await requireTenantScope(event, 'AI_USE', key.clientSiteId)
  await requireTenantScope(event, 'ARTICLE_WRITE', key.clientSiteId)
  const db = await getEnhancedPrisma(user)
  setResponseHeader(event, 'X-API-Version', '1')

  const site = await db.clientSite.findFirst({
    where: { id: key.clientSiteId },
    select: {
      id: true,
      name: true,
      domain: true,
      websiteUrl: true,
      language: true,
      focus: true,
      audience: true,
      keywords: true,
      aiToneOfVoice: true,
      voiceProfile: true,
      voiceProfileAt: true,
    },
  })
  if (!site) throw createError({ statusCode: 404, message: 'Site not found' })
  const voice = await voiceProfileFor(site)

  return {
    data: {
      name: site.name,
      domain: site.domain,
      websiteUrl: site.websiteUrl,
      language: site.language,
      focus: site.focus,
      audience: site.audience,
      keywords: site.keywords ?? [],
      toneOfVoice: site.aiToneOfVoice,
      voice: voice && {
        samples: voice.samples,
        address: voice.address,
        register: voice.register,
        speaker: voice.speaker,
        ownWords: voice.ownWords,
      },
    },
  }
})
