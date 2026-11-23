import { describe, expect, it } from 'vitest'

import { ARTICLE_SLUG_MAX_LENGTH, articleSlug } from '../../shared/utils/articleSlug'

describe('articleSlug', () => {
  it('normalizes like the editor and never ends on a cut hyphen', () => {
    expect(articleSlug('  Palkovice: proč se dům zasekne?  ')).toBe('palkovice-proc-se-dum-zasekne')
    const long = articleSlug(`${'a'.repeat(ARTICLE_SLUG_MAX_LENGTH - 1)} bcd`)
    expect(long.length).toBeLessThanOrEqual(ARTICLE_SLUG_MAX_LENGTH)
    expect(long.endsWith('-')).toBe(false)
    expect(articleSlug('!!!')).toBe('')
  })
})
