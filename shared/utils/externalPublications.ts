import { z } from 'zod'

import { normalizeFactCheckUrl } from './articleFactCheck'

export const EXTERNAL_PUBLICATION_LIMIT = 200

const coverageEntry = z.object({
  keyword: z.string().min(1).max(200),
  profile: z.string(),
  checkedAt: z.iso.datetime(),
  angle: z.string().max(300).nullable(),
  reason: z.string().max(300).nullable(),
})
export type ExternalCoverage = z.infer<typeof coverageEntry>
export const readExternalCoverage = (value: unknown): ExternalCoverage[] => {
  const parsed = z.array(coverageEntry).max(100).safeParse(value)
  return parsed.success ? parsed.data : []
}

export const externalTitleKey = (value: string) =>
  value
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()

export const coveredByExternalPublication = <T extends { title: string; coverage?: unknown }>(
  keyword: string,
  publications: readonly T[],
  profile?: string | null,
) => {
  const key = externalTitleKey(keyword)
  return key
    ? publications.find(
        (publication) =>
          externalTitleKey(publication.title) === key ||
          readExternalCoverage(publication.coverage).some(
            (entry) => entry.profile === profile && externalTitleKey(entry.keyword) === key,
          ),
      )
    : undefined
}

/** One URL per line; query strings are kept while fragments and default ports are normalized. */
export const parseExternalPublicationUrls = (text: string) => {
  const urls = new Set<string>()
  const invalid: string[] = []
  for (const line of text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)) {
    try {
      const url = normalizeFactCheckUrl(line)
      const parsed = new URL(url)
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || url.length > 2048) throw new Error()
      urls.add(url)
    } catch {
      invalid.push(line)
    }
  }
  return { urls: [...urls], invalid }
}
