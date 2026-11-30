export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const user = await getSessionUser(event)
  if (!user) throw createError({ statusCode: 401, message: t('common.errors.unauthorized')! })

  const { files, file } = await readImagePart(event, t)
  const uploadType = files.find((part) => part.name === 'type')?.data.toString() || 'article-image'
  if (!['article-image', 'client-logo', 'client-favicon', 'user-avatar', 'emoji'].includes(uploadType))
    throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  if (uploadType === 'user-avatar' || uploadType === 'emoji') {
    // Account avatars and emojis have their own authenticated, normalized upload routes.
    if (user.role !== 'superadmin') throw createError({ statusCode: 403, message: t('common.errors.forbidden')! })
  } else {
    await requireTenantScope(event, uploadType === 'article-image' ? 'ARTICLE_WRITE' : 'TENANT_SETTINGS')
  }
  if (!(await consumeRateLimit(`upload:${user.id}`, 30, 60)))
    throw createError({ statusCode: 429, message: t('common.errors.tooManyRequests')! })
  return processImageUpload({ user, file, uploadType: uploadType as ImageUploadType, t })
})
