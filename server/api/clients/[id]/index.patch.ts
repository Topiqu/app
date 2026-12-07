import type { ClientSiteUpdateArgs } from '~~/generated/zenstack/input'
import type { Language, SocialPlatform } from '~~/generated/zenstack/models'

import equal from 'fast-deep-equal'
import { randomBytes } from 'crypto'
import { DbNull } from '@zenstackhq/orm'
import { hasProPlan, manualBillingPlan } from '~~/shared/utils/plans'

export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const user = await getSessionUser(event)
  if (!user || !['superadmin', 'admin'].includes(user.role))
    throw createError({ statusCode: 401, message: t('common.errors.unauthorized')! })

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  if (user.role !== 'superadmin') await requireTenantScope(event, 'TENANT_SETTINGS', id)

  const db = await getEnhancedPrisma(user)
  const body = await readBody(event)
  const integrationFields = [
    'socials',
    'linkedinMode',
    'linkedinCompanyType',
    'gtagId',
    'allowGtag',
    'gamNetworkCode',
    'contentHome',
    ...PUBLICATION_CHANNELS.map(({ field }) => field),
  ]
  if (user.role !== 'superadmin' && integrationFields.some((field) => field in body))
    await requireTenantScope(event, 'INTEGRATION_CONTROL', id)
  if (body.domain !== undefined) {
    body.domain = normalizeDomain(String(body.domain))
    if (!isValidDomain(body.domain)) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  }

  delete body.id
  delete body.optimizedUrl

  const {
    socials,
    aiUser,
    linkedinMode,
    linkedinCompanyType: _linkedinCompanyType,
    accentColor,
    brandGradient,
    footerSettings,
    ...scalarBody
  } = body

  const clientSite = await db.clientSite.findUnique({
    where: { id },
    include: {
      socials: true,
      users: { where: { role: 'ai', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 1 },
    },
  })

  if (!clientSite) throw createError({ statusCode: 404, message: t('common.errors.clientNotFound')! })

  if (clientSite.deletedAt && body.deletedAt !== null)
    throw createError({ statusCode: 400, message: t('common.errors.clientDeactivated')! })

  // Tenants move domains through `/api/domain/pending`, which keeps the blog up until DNS is proven.
  if (user.role === 'superadmin' && body.domain && body.domain !== clientSite.domain) {
    if (domainError(body.domain, { allowCustom: true }))
      throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
    if (await isDomainTaken(body.domain, id))
      throw createError({ statusCode: 409, message: t('common.errors.subdomainExists')! })
  }

  const isSuperadmin = user.role === 'superadmin'

  const editableFields = isSuperadmin
    ? [...TENANT_EDITABLE_CLIENT_SITE_FIELDS, ...PRIVILEGED_CLIENT_SITE_FIELDS]
    : TENANT_EDITABLE_CLIENT_SITE_FIELDS
  const UpdateSchema = models.ClientSiteScalarSchema.pick(fieldMask(editableFields)).partial()

  const parsed = UpdateSchema.safeParse(pickFields(scalarBody, editableFields))
  if (!parsed.success) throw validationError(parsed.error)
  const data: any = { ...parsed.data }
  // The column is free text; anything but a known level would silently read as LOW in every prompt.
  if (data.aiControversyLevel !== undefined) {
    if (data.aiControversyLevel && !isControversyLevel(data.aiControversyLevel))
      throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
    data.aiControversyLevel ||= null
  }
  if (footerSettings !== undefined) {
    const footer = footerSettings === null ? null : FooterSettingsSchema.safeParse(footerSettings)
    if (footer && !footer.success) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
    if (footer && !hasAdvancedBranding(data.plan ?? clientSite.plan))
      throw createError({ statusCode: 403, message: t('common.preferences.footer.paidOnly')! })
    data.footerSettings = footer?.success ? footer.data : DbNull
  }
  if (accentColor !== undefined) {
    const parsedColor = accentColor === null || accentColor === '' ? null : normalizeAccentColor(accentColor)
    if (parsedColor === null && accentColor !== null && accentColor !== '')
      throw createError({
        statusCode: 400,
        statusMessage: 'Invalid brand color',
        data: { code: 'BRAND_COLOR_INVALID' },
      })
    data.accentColor = parsedColor
  }
  if (brandGradient !== undefined) {
    const nextGradient = brandGradient === null ? null : parseBrandGradient(brandGradient)
    if (nextGradient === null && brandGradient !== null)
      throw createError({
        statusCode: 400,
        statusMessage: 'Invalid brand gradient',
        data: { code: 'BRAND_GRADIENT_INVALID' },
      })
    if (
      nextGradient &&
      !hasAdvancedBranding(data.plan ?? clientSite.plan) &&
      !equal(nextGradient, parseBrandGradient(clientSite.brandGradient))
    )
      throw createError({
        statusCode: 403,
        statusMessage: 'Brand gradients require a paid plan',
        data: { code: 'PAID_PLAN_REQUIRED' },
      })
    // A bare null is rejected for a nullable Json column; ZenStack needs the DbNull sentinel.
    data.brandGradient = nextGradient ?? DbNull
  }
  if (
    data.typographyPreset === 'CUSTOM' &&
    !hasAdvancedBranding(data.plan ?? clientSite.plan) &&
    clientSite.typographyPreset !== 'CUSTOM'
  )
    throw createError({
      statusCode: 403,
      statusMessage: 'Custom fonts require a paid plan',
      data: { code: 'PAID_PLAN_REQUIRED' },
    })
  if (data.autoRelease === true && !clientSite.autoRelease && !hasProPlan(data.plan ?? clientSite.plan))
    throw createError({
      statusCode: 403,
      statusMessage: 'Publishing without review requires the Pro plan',
      data: { code: 'PLAN_UPGRADE_REQUIRED' },
    })
  if (RELEASE_SCHEDULE_FIELDS.some((field) => field in data)) {
    // Validated as a whole: a window or interval is only wrong relative to its other end.
    const schedule = releaseScheduleOf({ ...clientSite, ...data })
    const invalid = schedule && releaseScheduleError(schedule)
    if (invalid)
      throw createError({
        statusCode: 400,
        statusMessage: `Invalid release schedule: ${invalid}`,
        data: { code: 'RELEASE_SCHEDULE_INVALID' },
      })
    // A changed rhythm starts over from now rather than from a slot the old rules picked.
    data.nextReleaseAt = schedule ? nextRelease(schedule, {}) : null
  }
  if (data.translationLanguages !== undefined) {
    const selected = [...new Set(data.translationLanguages as Language[])]
    const previous = new Set(clientSite.translationLanguages)
    const limit = translationLanguageLimit({
      plan: data.plan ?? clientSite.plan,
      extraTranslationLanguages: data.extraTranslationLanguages ?? clientSite.extraTranslationLanguages,
    })
    // Removing or reordering stays possible after a downgrade left the selection above the allowance.
    const onlyShrinks = selected.every((language) => previous.has(language))
    if (selected.length > limit && !onlyShrinks)
      throw createError({ statusCode: 403, message: t('common.translationLanguages.overLimit')! })
    data.translationLanguages = selected
  }
  const domainChanged = typeof data.domain === 'string' && data.domain !== clientSite.domain
  if (domainChanged) Object.assign(data, domainVerificationDefaults(data.domain, randomBytes(24).toString('base64url')))

  if (scalarBody.description !== undefined)
    data.description = scalarBody.description ? sanitizeHtml(scalarBody.description) : null
  if (scalarBody.deletedAt !== undefined) {
    const { membership } = await requireTenantMember(event, id)
    if (membership.role !== 'OWNER') throw createError({ statusCode: 403, message: t('common.errors.forbidden')! })
    if (scalarBody.deletedAt === null && !isSuperadmin)
      throw createError({ statusCode: 403, message: t('common.errors.unauthorized')! })
    data.deletedAt = scalarBody.deletedAt === null ? null : new Date()
  }

  const aiUserPayload = aiUser
  const currentAiUser = clientSite.users[0]
  const hasAiPayload = aiUserPayload && Object.values(aiUserPayload).some((v) => v !== '')

  // AI identity and writing preferences are configuration, not article consumption. Keeping them
  // editable on Basic lets the client prepare the workspace before activating AI generation.
  if (hasAiPayload) {
    const author = currentAiUser ?? (await ensureAiAuthor(id))
    // The form previews a default name for older sites. Keep the allocated suffix if that name was taken.
    const username =
      !currentAiUser && aiUserPayload.username === defaultAiAuthorName(clientSite.name, clientSite.language)
        ? author.username
        : aiUserPayload.username
    // `avatarUrl` is deliberately absent: it belongs to `ai-avatar.post`/`.delete`, which write it
    // straight to the row. Saving settings used to send it back and blank it out.
    const aiData = {
      bio: aiUserPayload.bio || '',
      ...(username ? { username } : {}),
    }

    const updatedAiUser = await db.user.update({ where: { id: author.id }, data: aiData })
    await invalidateAuthor(author.id)
    const aiChanges = auditChanges(author, updatedAiUser, Object.keys(aiData))
    if (Object.keys(aiChanges).length)
      await logAction({
        action: 'AI_USER_UPDATE',
        userId: user.id,
        clientSiteId: id,
        ip: getIp(event),
        metadata: { aiUserId: author.id, updatedFields: Object.keys(aiChanges), changes: aiChanges },
      })
  }

  if (socials) {
    const incoming = socials as { platform: SocialPlatform; url: string }[]
    const existing = clientSite.socials
    const operations = []

    const toDelete = existing.filter((e) => !incoming.find((i) => i.platform === e.platform)).map((s) => s.platform)
    if (toDelete.length)
      operations.push(db.social.deleteMany({ where: { clientSiteId: id, platform: { in: toDelete } } }))

    for (const s of incoming) {
      const exists = existing.find((e) => e.platform === s.platform)
      if (exists) {
        if (exists.url !== s.url)
          operations.push(
            db.social.updateMany({ where: { clientSiteId: id, platform: s.platform }, data: { url: s.url } }),
          )
      } else {
        operations.push(db.social.create({ data: { clientSiteId: id, platform: s.platform, url: s.url } }))
      }
    }

    if (operations.length) await Promise.all(operations)
  }

  // The settings form always sends `linkedinMode`, so this runs for tenants that never connected
  // LinkedIn too. There is nothing to set a publish mode on until they do — the row is created by
  // the OAuth callback, which is the only place a real `linkedinOrgId` comes from. This used to
  // fabricate one with `linkedinOrgId: 'placeholder'`, which the unique index let exactly one
  // tenant get away with; everyone else's settings save died on a unique-key violation.
  let previousLinkedinMode: string | null = null
  let updatedLinkedinMode: string | null = null
  if (linkedinMode !== undefined) {
    // Personal is the only connectable type, but a tenant may still carry an older 'pages' row —
    // hence no `type` filter, so its publish mode stays editable.
    const company = await db.linkedinCompany.findFirst({ where: { clientSiteId: id } })

    if (company) {
      previousLinkedinMode = company.mode
      await db.linkedinCompany.update({ where: { id: company.id }, data: { mode: linkedinMode } })
      updatedLinkedinMode = linkedinMode
    }
  }

  const planChanged = data.plan !== undefined && data.plan !== clientSite.plan
  // Without a subscription no invoice funds the plan; as at creation, only PERMANENT billing does.
  const manualBilling = planChanged && !clientSite.stripeSubscriptionId ? manualBillingPlan(data.plan) : undefined
  if (manualBilling) data.billingPlan = manualBilling
  const languagesBilled = data.extraTranslationLanguages !== undefined
  const updateArgs = {
    where: { id },
    data,
    include: {
      socials: true,
      users: { where: { role: 'ai' as const, deletedAt: null }, orderBy: { createdAt: 'asc' as const }, take: 1 },
    },
  } satisfies ClientSiteUpdateArgs

  // A plan column without matching ClientFeature rows is not a valid committed state. Keep the
  // superadmin plan write and entitlement synchronization behind the same tenant-row lock.
  const updatedSite =
    planChanged || languagesBilled
      ? await serializableTransaction(async (tx) => {
          const site = await tx.clientSite.update(updateArgs)
          if (planChanged) await syncPlanFeatures(tx, id)
          else await recalcFeatureBilling(tx, id, site.plan, site.billingPlan)
          return planChanged ? tx.clientSite.findUniqueOrThrow({ where: { id }, include: updateArgs.include }) : site
        })
      : await db.clientSite.update(updateArgs)
  if (planChanged && updatedSite.plan === 'BASIC') await cancelTranslationLanguageSubscription(id)
  // "Translate everything" covers what smart selection held back; the queue drains it as usual.
  if (updatedSite.translationSelection === 'ALL' && clientSite.translationSelection !== 'ALL')
    await db.articleTranslation.updateMany({
      where: { clientSiteId: id, status: 'SKIPPED' },
      data: { status: 'PENDING', updatedAt: new Date() },
    })

  if (domainChanged) {
    await logAction({
      action: 'DOMAIN_CHANGED',
      userId: user.id,
      clientSiteId: id,
      ip: getIp(event),
      metadata: { previousDomain: clientSite.domain, domain: updatedSite.domain, verificationReset: true },
    })
  }

  const socialSettings = (rows: { platform: SocialPlatform; url: string }[]) =>
    rows.map(({ platform, url }) => ({ platform, url })).sort((a, b) => a.platform.localeCompare(b.platform))
  const aiSettings = (rows: typeof updatedSite.users) => {
    const ai = rows[0]
    return ai ? { username: ai.username, bio: ai.bio } : null
  }
  const changes = auditChanges(
    {
      ...clientSite,
      socials: socialSettings(clientSite.socials),
      aiUser: aiSettings(clientSite.users),
      linkedinMode: previousLinkedinMode,
    },
    {
      ...updatedSite,
      socials: socialSettings(updatedSite.socials),
      aiUser: aiSettings(updatedSite.users),
      linkedinMode: updatedLinkedinMode,
    },
    [
      ...editableFields.filter((field) => field in data),
      ...['deletedAt', 'nextReleaseAt'].filter((field) => field in data),
      ...(socials ? ['socials'] : []),
      ...(hasAiPayload ? ['aiUser'] : []),
      'linkedinMode',
    ],
  )
  if (Object.keys(changes).length)
    await logAction({
      action: 'CLIENT_SITE_UPDATE',
      userId: user.id,
      clientSiteId: id,
      ip: getIp(event),
      metadata: { updatedFields: Object.keys(changes), changes },
    })

  const ai = updatedSite.users[0]
  return {
    clientSite: {
      ...updatedSite,
      socials: updatedSite.socials.map((s) => ({ platform: s.platform, url: s.url })),
      aiUser: ai ? { username: ai.username, bio: ai.bio, avatarUrl: ai.avatarUrl } : null,
      users: undefined,
    },
  }
})
