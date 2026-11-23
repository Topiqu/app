import { describe, expect, it } from 'vitest'

import csCommon from '../../i18n/locales/cs/common.json'
import enCommon from '../../i18n/locales/en/common.json'

const MESSAGE_KEYS = [
  'rejected',
  'notImage',
  'formatNotAllowed',
  'notSquare',
  'faviconSquare',
  'faviconDimensions',
  'tooLarge',
  'tooSmall',
  'dimensionsTooLarge',
  'dimensionsTooSmall',
  'unreadable',
]

describe('upload rejections', () => {
  it('names every rejection in both locales', () => {
    for (const key of MESSAGE_KEYS) {
      expect((enCommon.common.upload as Record<string, string>)[key], `en ${key}`).toBeTruthy()
      expect((csCommon.common.upload as Record<string, string>)[key], `cs ${key}`).toBeTruthy()
    }
  })
})
