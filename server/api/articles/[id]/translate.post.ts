import { z } from 'zod'
import { Language } from '~~/generated/zenstack/models'
export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: t('common.errors.missing')! })

  const user = await requireUser(event, { minRole: 'admin', clientSite: true })
  await requireTenantScope(event, 'AI_USE', user.clientSiteId)
  await requireArticleAccess(event, id)

  await ensureMinAccountAge(event, user.id)

  const body = await readValidatedBody(
    event,
    z.object({
      language: z.enum(Language).optional(),
      replace: z.boolean().default(false),
      expectedUpdatedAt: z.iso.datetime().nullable().optional(),
      background: z.boolean().default(false),
    }).parse,
  )

  return requestArticleTranslation(event, { user, t, id, body })
})
