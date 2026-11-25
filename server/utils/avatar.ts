import sharp from 'sharp'
import { DetectModerationLabelsCommand, RekognitionClient } from '@aws-sdk/client-rekognition'

export const AVATAR_SIZE = 512
export const AVATAR_CONTENT_TYPE = 'image/webp'

const SUPPORTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'heif', 'tiff'])

export async function prepareAvatar(input: Uint8Array) {
  if (!input.length || input.length > AVATAR_MAX_UPLOAD_BYTES) {
    throw createError({
      statusCode: input.length ? 413 : 400,
      statusMessage: input.length ? 'Avatar is too large' : 'Avatar is empty',
    })
  }

  try {
    const image = sharp(input, { animated: false, failOn: 'warning', limitInputPixels: 40_000_000 }).rotate()
    const metadata = await image.metadata()
    if (!metadata.format || !SUPPORTED_FORMATS.has(metadata.format) || !metadata.width || !metadata.height)
      throw new Error('Unsupported image')

    return await image
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover', position: 'centre', withoutEnlargement: false })
      .webp({ quality: 86, effort: 5 })
      .toBuffer()
  } catch (error: any) {
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 415,
      statusMessage: 'Invalid or unsupported image',
      data: { code: 'IMAGE_INVALID' },
    })
  }
}

// Rekognition being down must not block an avatar upload, so only its own 422 verdict propagates.
export async function moderateAvatar(avatar: Uint8Array) {
  const config = useRuntimeConfig()
  const rekognition = new RekognitionClient({
    region: config.awsRegion,
    maxAttempts: 2,
    credentials: { accessKeyId: config.awsAccessKeyId, secretAccessKey: config.awsSecretAccessKey },
  })

  try {
    const moderation = await rekognition.send(
      new DetectModerationLabelsCommand({ Image: { Bytes: avatar }, MinConfidence: 75 }),
      { abortSignal: AbortSignal.timeout(8000) },
    )
    if (moderation.ModerationLabels?.length) {
      throw createError({
        statusCode: 422,
        statusMessage: 'Avatar blocked by content moderation',
        data: {
          code: 'IMAGE_BLOCKED',
          reasons: moderation.ModerationLabels.map((label) => label.Name).filter(Boolean),
        },
      })
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error && error.statusCode === 422) throw error
    await reportCaughtError('Avatar moderation unavailable', new Error('AVATAR_MODERATION_UNAVAILABLE')).catch(() => {})
  } finally {
    rekognition.destroy()
  }
}

export function avatarKeyFromUrl(url: string | null | undefined, cdnUrl: string) {
  if (!url) return null
  try {
    const candidate = new URL(url)
    const cdn = new URL(cdnUrl)
    if (candidate.origin !== cdn.origin || !candidate.pathname.startsWith('/avatars/')) return null
    return candidate.pathname.slice(1)
  } catch {
    return null
  }
}
