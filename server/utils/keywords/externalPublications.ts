import type { Language } from '~~/generated/zenstack/models'
import type { ExternalCoverage } from '~~/shared/utils/externalPublications'

import {
  EXTERNAL_PUBLICATION_LIMIT,
  externalTitleKey,
  readExternalCoverage,
} from '~~/shared/utils/externalPublications'

export const externalPublicationsFor = (clientSiteId: string, language: Language) =>
  prisma.externalPublication.findMany({
    where: { clientSiteId, language },
    select: { id: true, title: true, excerpt: true, url: true, fetchedAt: true, coverage: true },
    orderBy: { fetchedAt: 'desc' },
    take: EXTERNAL_PUBLICATION_LIMIT,
  })

type Assessment = {
  covered: { index: number; article: number }[]
  expansions: { index: number; article: number; angle: string; reason: string }[]
}

/** Existing assessment results only, never another classifier or CMS edit. */
export const externalCoverageDecisions = (
  publications: readonly { id: string }[],
  internalCount: number,
  keywords: readonly string[],
  assessment: Assessment,
  profile: string,
  now: Date,
) => {
  const byPublication = new Map<string, ExternalCoverage[]>()
  for (const match of assessment.covered) {
    const publication = publications[match.article - internalCount]
    const keyword = keywords[match.index]
    if (!publication || !keyword) continue
    const expansion = assessment.expansions.find((item) => item.index === match.index && item.article === match.article)
    const entries = byPublication.get(publication.id) ?? []
    entries.push({
      keyword,
      profile,
      checkedAt: now.toISOString(),
      angle: expansion?.angle ?? null,
      reason: expansion?.reason ?? null,
    })
    byPublication.set(publication.id, entries)
  }
  return byPublication
}

export const mergeExternalCoverage = (
  prior: unknown,
  assessed: readonly string[],
  added: readonly ExternalCoverage[],
  profile: string,
) => {
  const keys = new Set(assessed.map(externalTitleKey))
  return [
    ...added,
    ...readExternalCoverage(prior).filter(
      (entry) => entry.profile === profile && !keys.has(externalTitleKey(entry.keyword)),
    ),
  ].slice(0, 100)
}

/** Lock the same tenant row as imports; ignore an old assessment if a page was refreshed meanwhile. */
export const saveExternalCoverage = async (
  clientSiteId: string,
  publications: readonly { id: string; fetchedAt: Date; coverage: unknown }[],
  assessed: readonly string[],
  decisions: ReadonlyMap<string, ExternalCoverage[]>,
  profile: string,
) => {
  if (!publications.length || !assessed.length) return
  const ids = publications.filter((row) => decisions.has(row.id) || readExternalCoverage(row.coverage).length)
  if (!ids.length) return
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ClientSite" WHERE id = ${clientSiteId} FOR UPDATE`
    const site = await tx.clientSite.findUnique({
      where: { id: clientSiteId },
      select: {
        id: true,
        focus: true,
        audience: true,
        keywords: true,
        language: true,
        keywordMarket: true,
        domain: true,
      },
    })
    // Discard in-flight results for an outdated blog profile rather than replacing newer coverage.
    if (!site || planProfile(site) !== profile) return
    for (const snapshot of ids) {
      const row = await tx.externalPublication.findFirst({
        where: { id: snapshot.id, clientSiteId, fetchedAt: snapshot.fetchedAt },
        select: { coverage: true },
      })
      if (!row) continue
      await tx.externalPublication.updateMany({
        where: { id: snapshot.id, clientSiteId, fetchedAt: snapshot.fetchedAt },
        data: { coverage: mergeExternalCoverage(row.coverage, assessed, decisions.get(snapshot.id) ?? [], profile) },
      })
    }
  })
}
