import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { BlogAppearanceSchema } from '~~/shared/siteSchemas'

const schema = z.object({
  name: z.string().trim().min(1).max(80),
  subdomain: z.string().trim().toLowerCase().optional().default(''),
  domain: z.string().trim().toLowerCase().optional(),
  domainType: z.enum(['SUBDOMAIN', 'CUSTOM']).default('SUBDOMAIN'),
  selectedPlan: z.enum(['BASIC', 'STARTER', 'PRO', 'PREMIUM', 'CUSTOM']).default('BASIC'),
  language: LanguageSchema,
  ...BlogAppearanceSchema.shape,
  theme: z.enum(ThemeSchema.options).default('indigo'),
})

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  if (user.role === 'ai') throw createError({ statusCode: 403, message: 'AI users cannot create blogs' })

  const allowed = await consumeRateLimit(`tenant-create:${user.id}`, 5, 60 * 60)
  if (!allowed)
    throw createError({ statusCode: 429, message: 'Too many blog creation attempts', data: { code: 'RATE_LIMITED' } })

  const body = await readValidatedBody(event, schema.parse)
  const baseDomain = normalizeDomain(useRuntimeConfig(event).public.baseDomain || 'topiqu.com')
  let domain: string

  if (body.domainType === 'CUSTOM') {
    domain = normalizeDomain(body.domain || '')
    if (body.selectedPlan === 'BASIC' || !isValidDomain(domain) || isManagedDomain(domain, baseDomain))
      throw createError({
        statusCode: 400,
        message: 'Invalid custom domain for selected plan',
        data: { code: 'INVALID_DOMAIN' },
      })
  } else {
    const subdomain = body.domain || body.subdomain
    const subdomainReason = validateSubdomain(subdomain)
    if (subdomainReason)
      throw createError({
        statusCode: 400,
        message: 'Invalid or reserved subdomain',
        data: { code: 'INVALID_SUBDOMAIN', reason: subdomainReason },
      })
    domain = `${subdomain}.${baseDomain}`
  }

  const session = await prisma.session.findFirst({
    where: { id: user.sessionId, userId: user.id },
    select: { id: true },
  })
  if (!session)
    throw createError({ statusCode: 401, message: 'Active session required', data: { code: 'SIGN_IN_REQUIRED' } })

  const [domainConflict, nameConflict] = await Promise.all([
    isDomainTaken(domain),
    prisma.clientSite.findUnique({ where: { name: body.name }, select: { id: true } }),
  ])
  if (domainConflict)
    throw createError({
      statusCode: 409,
      message: 'Domain already exists',
      data: { code: body.domainType === 'CUSTOM' ? 'DOMAIN_TAKEN' : 'SUBDOMAIN_TAKEN' },
    })
  if (nameConflict)
    throw createError({ statusCode: 409, message: 'Blog name already exists', data: { code: 'NAME_TAKEN' } })

  let site: { id: string; name: string; domain: string; language: Language }
  try {
    site = await prisma.$transaction(async (tx) => {
      const created = await tx.clientSite.create({
        data: {
          name: body.name,
          domain,
          language: body.language,
          theme: body.theme,
          accentColor: normalizeAccentColor(body.accentColor),
          brandGradient: parseBrandGradient(body.brandGradient) ?? undefined,
          typographyPreset: body.typographyPreset ?? 'MODERN',
          tagline: body.tagline || null,
          plan: 'BASIC',
          ...domainVerificationDefaults(domain, randomBytes(24).toString('base64url'), baseDomain),
        },
        select: { id: true, name: true, domain: true, language: true },
      })

      await ensureAiAuthor(created.id, tx)

      await tx.tenantMembership.create({
        data: { clientSiteId: created.id, userId: user.id, role: 'OWNER', scopes: [...TENANT_SCOPES] },
      })
      await tx.session.update({ where: { id: session.id }, data: { clientSiteId: created.id } })
      if (user.role === 'reader' || !user.clientSiteId) {
        await tx.user.update({
          where: { id: user.id },
          data: { role: user.role === 'reader' ? 'admin' : user.role, clientSiteId: user.clientSiteId || created.id },
        })
      }

      await logAction({
        action: 'TENANT_CREATED',
        userId: user.id,
        clientSiteId: created.id,
        ip: getIp(event),
        metadata: { source: 'self_service', domain: created.domain, plan: 'BASIC', intendedPlan: body.selectedPlan },
        tx,
      })

      return created
    })
  } catch (error: unknown) {
    if (isUniqueViolation(error)) {
      const detail = databaseErrorMessage(error)
      const code =
        detail.includes('ClientSite_name_key') || detail.includes('(name)')
          ? 'NAME_TAKEN'
          : body.domainType === 'CUSTOM'
            ? 'DOMAIN_TAKEN'
            : 'SUBDOMAIN_TAKEN'
      throw createError({ statusCode: 409, message: 'Blog already exists', data: { code } })
    }
    throw error
  }

  return site
})
