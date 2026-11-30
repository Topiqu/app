/**
 * Uploads an image into the site's media library, for use as `coverMediaId`. Same pipeline as the editor:
 * decoded and moderated, normalized to WebP and stored under a server-generated key.
 */
export default defineEventHandler(async (event) => {
  const { key } = await requireApiKey(event, 'WRITE')
  const { translate: t } = await useServerI18n(event)
  const user = await actAsApiKeyMember(event, key)
  await requireTenantScope(event, 'ARTICLE_WRITE', key.clientSiteId)
  setResponseHeader(event, 'X-API-Version', '1')

  const { file } = await readImagePart(event, t)
  if (!(await consumeRateLimit(`upload:${user.id}`, 30, 60)))
    throw createError({ statusCode: 429, message: 'Rate limit exceeded', data: { code: 'RATE_LIMITED' } })

  const uploaded = await processImageUpload({ user, file, uploadType: 'article-image', t })
  const asset = uploaded.mediaAsset
  if (!asset) throw createError({ statusCode: 500, message: 'Upload failed' })
  await logApiAction(event, key, 'API_MEDIA_UPLOADED', { mediaAssetId: asset.id, reused: !!uploaded.reused })
  setResponseStatus(event, uploaded.reused ? 200 : 201)
  return {
    data: {
      id: asset.id,
      url: asset.deliveryUrl || asset.url,
      width: asset.width ?? null,
      height: asset.height ?? null,
      mimeType: asset.mimeType ?? null,
      sizeBytes: asset.sizeBytes ?? null,
      filename: asset.originalFilename ?? null,
      reused: Boolean(uploaded.reused),
      createdAt: new Date(asset.createdAt).toISOString(),
    },
  }
})
