import { describe, expect, it } from 'vitest'

import { ARTICLE_QUALITY_CHOICES, articleQualityOf } from '../../shared/utils/articleQuality'
import {
  articleCreditsForPlan,
  articleCreditCost,
  affordableArticleCount,
  nextArticleCreditMonth,
  PLAN_ARTICLE_CREDITS,
  TRIAL_ARTICLE_CREDITS,
} from '../../shared/utils/articleCredits'

describe('article quality levels', () => {
  it('offers the base article and Ultra, and reads the former middle level as the base one', () => {
    expect(ARTICLE_QUALITY_CHOICES).toEqual(['STANDARD', 'ULTRA'])
    expect(['STANDARD', 'HIGH', 'ULTRA', undefined, 'unknown'].map(articleQualityOf)).toEqual([
      'STANDARD',
      'STANDARD',
      'ULTRA',
      'STANDARD',
      'STANDARD',
    ])
  })
})

describe('article allowance policy', () => {
  it.each([
    ['STANDARD', 1],
    // The former middle level is the base article now.
    ['HIGH', 1],
    ['ULTRA', 3],
    [undefined, 1],
    ['unknown', 1],
  ] as const)('prices %s at %s credits', (quality, expected) => {
    expect(articleCreditCost(quality)).toBe(expected)
  })

  it('counts whole affordable articles for the selected quality', () => {
    expect(affordableArticleCount(5, 'STANDARD')).toBe(5)
    expect(affordableArticleCount(5, 'HIGH')).toBe(5)
    expect(affordableArticleCount(5, 'ULTRA')).toBe(1)
    expect(affordableArticleCount(2, 'ULTRA')).toBe(0)
    expect(affordableArticleCount(-1, 'HIGH')).toBe(0)
  })
  it('keeps the trial and plan quantities explicit', () => {
    expect(TRIAL_ARTICLE_CREDITS).toBe(5)
    expect(PLAN_ARTICLE_CREDITS).toEqual({ STARTER: 15, PRO: 50, PREMIUM: 100, CUSTOM: 100 })
  })

  it('does not grant articles to plans outside the paid AI catalog', () => {
    expect(articleCreditsForPlan('STARTER')).toBe(15)
    expect(articleCreditsForPlan('PRO')).toBe(50)
    expect(articleCreditsForPlan('PREMIUM')).toBe(100)
    expect(articleCreditsForPlan('BASIC')).toBe(0)
    expect(articleCreditsForPlan(null)).toBe(0)
  })

  it('clamps monthly periods to the final day of shorter months', () => {
    expect(nextArticleCreditMonth(new Date('2027-01-31T14:30:00.000Z')).toISOString()).toBe('2027-02-28T14:30:00.000Z')
    expect(nextArticleCreditMonth(new Date('2028-01-31T14:30:00.000Z')).toISOString()).toBe('2028-02-29T14:30:00.000Z')
  })
})
