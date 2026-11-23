import { describe, expect, it } from 'vitest'

import { imageFrameScale } from '../../app/composables/useAvatarCropper'

describe('publication brand assets', () => {
  it('keeps complete images visible in contain mode and fills the frame in crop mode', () => {
    expect(imageFrameScale(1600, 500, 320, 100, 'contain')).toBe(0.2)
    expect(imageFrameScale(1600, 500, 320, 320, 'contain')).toBe(0.2)
    expect(imageFrameScale(1600, 500, 320, 320, 'cover')).toBe(0.64)
  })
})
