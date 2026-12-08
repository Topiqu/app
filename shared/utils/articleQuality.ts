/** Every value the database holds. `HIGH` was a middle level until December 2026; it reads as the base one. */
export const ARTICLE_QUALITY_LEVELS = ['STANDARD', 'HIGH', 'ULTRA'] as const

export type ArticleQuality = (typeof ARTICLE_QUALITY_LEVELS)[number]

/** What a person chooses between: the base article and the flagship one. */
export const ARTICLE_QUALITY_CHOICES = ['STANDARD', 'ULTRA'] as const satisfies readonly ArticleQuality[]

/**
 * Tiers differ by their models (`ARTICLE_WRITERS`, `ARTICLE_EDITORS`, `ARTICLE_VERIFIERS`), not effort: past
 * `high` the larger models spend far more tokens for little gain.
 */
export const ARTICLE_QUALITY_EFFORT = {
  STANDARD: 'high',
  HIGH: 'high',
  ULTRA: 'high',
} as const satisfies Record<ArticleQuality, string>

/** A blog saved on the former middle level writes the base article: the two are one pipeline and one price now. */
export const articleQualityOf = (value: unknown): (typeof ARTICLE_QUALITY_CHOICES)[number] =>
  value === 'ULTRA' ? 'ULTRA' : 'STANDARD'
