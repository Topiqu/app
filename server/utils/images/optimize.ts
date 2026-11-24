import sharp from 'sharp'

export const IMMUTABLE_IMAGE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

export const optimizeGeneratedImage = async (input: Uint8Array) => {
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, effort: 5 })
    .toBuffer({ resolveWithObject: true })

  return {
    data: new Uint8Array(data),
    width: info.width,
    height: info.height,
    contentType: 'image/webp' as const,
    extension: 'webp' as const,
  }
}

/**
 * True for a cut-out on a plain backdrop: most of the frame's edge is one colour. Measured on a shop's
 * galleries on 24 November 2026: packshots 0.90–1.00 of the edge, a model against white 0.67, scenes 0.04–0.55.
 */
export const hasPlainBackground = async (input: Uint8Array) => {
  const size = 48
  const { data, info } = await sharp(input)
    .resize(size, size, { fit: 'fill' })
    .flatten({ background: '#fff' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const edge: number[][] = []
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (x < 2 || y < 2 || x >= size - 2 || y >= size - 2) {
        const at = (y * size + x) * info.channels
        edge.push([data[at]!, data[at + 1]!, data[at + 2]!])
      }
  const median = [0, 1, 2].map(
    (channel) => edge.map((pixel) => pixel[channel]!).sort((a, b) => a - b)[edge.length >> 1]!,
  )
  const alike = edge.filter((pixel) => pixel.every((value, channel) => Math.abs(value - median[channel]!) <= 12))
  return alike.length / edge.length >= 0.6
}
