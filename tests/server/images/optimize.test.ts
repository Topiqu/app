import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { hasPlainBackground, optimizeGeneratedImage } from '../../../server/utils/images/optimize'

describe('optimizeGeneratedImage', () => {
  it('converts generated images to a bounded WebP while preserving aspect ratio', async () => {
    const source = await sharp({
      create: { width: 1600, height: 1000, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer()

    const optimized = await optimizeGeneratedImage(source)
    const metadata = await sharp(optimized.data).metadata()

    expect(optimized).toMatchObject({ width: 1280, height: 800, contentType: 'image/webp', extension: 'webp' })
    expect(metadata).toMatchObject({ format: 'webp', width: 1280, height: 800 })
    expect(optimized.data.byteLength).toBeLessThan(source.byteLength)
  })

  it('never enlarges a small source', async () => {
    const source = await sharp({
      create: { width: 320, height: 200, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer()

    expect(await optimizeGeneratedImage(source)).toMatchObject({ width: 320, height: 200 })
  })
})

describe('hasPlainBackground', () => {
  const canvas = (background: string) => sharp({ create: { width: 960, height: 640, channels: 3, background } })
  const object = { input: { create: { width: 500, height: 200, channels: 3 as const, background: '#8a5a2b' } } }

  it('recognises a cut-out on a plain backdrop, transparent or white', async () => {
    expect(await hasPlainBackground(await canvas('#ffffff').composite([object]).jpeg().toBuffer())).toBe(true)
    const transparent = sharp({
      create: { width: 960, height: 640, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
    expect(await hasPlainBackground(await transparent.composite([object]).png().toBuffer())).toBe(true)
  })

  it('does not take a scene for one', async () => {
    // Half field, half sky, a figure reaching the top edge: no colour holds most of the frame's edge.
    const scene = await canvas('#6b7f3a')
      .composite([
        { input: { create: { width: 960, height: 300, channels: 3, background: '#9db8d9' } }, top: 0, left: 0 },
        { input: { create: { width: 300, height: 640, channels: 3, background: '#2b2f45' } }, top: 0, left: 330 },
      ])
      .jpeg()
      .toBuffer()
    expect(await hasPlainBackground(scene)).toBe(false)
  })
})
