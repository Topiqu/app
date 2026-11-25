export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const { user } = await requireTenantScope(event, 'TENANT_SETTINGS')
  await requirePaidPlan(user.clientSiteId, t('emoji.planRequired')!)

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  const shortcode = normalizeEmojiShortcode(String((await readBody(event))?.shortcode || ''))
  if (!isValidEmojiShortcode(shortcode)) throw createError({ statusCode: 400, message: t('emoji.invalidShortcode')! })

  const db = await getEnhancedPrisma(user)
  const { count } = await db.emoji
    .updateMany({ where: { id, clientSiteId: user.clientSiteId }, data: { shortcode } })
    .catch((error: unknown) => {
      if (isUniqueViolation(error)) throw createError({ statusCode: 409, message: t('emoji.duplicateShortcode')! })
      throw error
    })
  if (!count) throw createError({ statusCode: 404, message: t('common.errors.notFound')! })
  const emoji = await db.emoji.findUniqueOrThrow({
    where: { id },
    select: { id: true, shortcode: true, imageUrl: true, _count: { select: { emojiReactions: true } } },
  })

  return { emoji }
})
