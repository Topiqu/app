// A prose case with `site` gets its first-party knowledge from the real retrieval over a locally indexed
// copy of that site, not from a hand-written fixture: the writer then sees what production would hand it.
// Pages and the cases that use them live in tests/eval/.local (gitignored), since they are real shops' content.
import { vi } from 'vitest'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

/** A page of the site; without a URL it is a note the publisher wrote for its articles. */
type Page = { url?: string | null; title: string; text: string }
/** What the owner of a new blog enters about it. */
export type SiteProfile = {
  name: string
  language: string
  websiteUrl: string
  focus: string
  audience: string
  keywords: string[]
  toneOfVoice: string
}
const LOCAL = join('tests', 'eval', '.local')

export const localCases = <T>(): T[] => {
  const file = join(LOCAL, 'cases.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T[]) : []
}

const ready = new Map<string, Promise<string>>()

/** Runs server code that reads the auto-imported `prisma` against the local database. */
const withDatabase = async <T>(db: unknown, run: () => Promise<T>) => {
  const stubbed = (globalThis as { prisma?: unknown }).prisma
  vi.stubGlobal('prisma', db)
  try {
    return await run()
  } finally {
    vi.stubGlobal('prisma', stubbed)
  }
}

const seed = async (slug: string, db: any) => {
  const file = join(LOCAL, 'sites', `${slug}.json`)
  if (!existsSync(file)) throw new Error(`No pages for eval site ${slug}: ${file}`)
  // Either the pages alone, or the pages with the shop's product feed and what its owner would enter about the
  // blog (`profile`), as a tenant with products has it.
  const stored = JSON.parse(readFileSync(file, 'utf8')) as
    Page[] | { feed?: string; currency?: string; profile?: SiteProfile; pages: Page[] }
  const {
    pages,
    feed,
    currency = 'CZK',
    profile,
  } = Array.isArray(stored) ? { pages: stored, feed: undefined, profile: undefined } : stored
  const domain = `${slug}.eval.local`
  const entered = profile
    ? {
        name: profile.name,
        language: profile.language,
        websiteUrl: profile.websiteUrl,
        focus: profile.focus,
        audience: profile.audience,
        keywords: profile.keywords,
        aiToneOfVoice: profile.toneOfVoice,
      }
    : {}
  const found = await db.clientSite.findUnique({ where: { domain }, select: { id: true } })
  if (found && profile) await db.clientSite.update({ where: { id: found.id }, data: entered })
  const site =
    found ??
    (await db.clientSite.create({
      data: { name: `Eval ${slug}`, domain, plan: 'PREMIUM', language: 'cs', ...entered },
      select: { id: true },
    }))
  const existing = new Set(
    (
      await db.knowledgeSource.findMany({
        where: { clientSiteId: site.id, deletedAt: null },
        select: { contentHash: true },
      })
    ).map((source: { contentHash: string }) => source.contentHash),
  )
  for (const page of pages) {
    const contentHash = createHash('sha256').update(page.text).digest('hex')
    if (existing.has(contentHash)) continue
    await db.knowledgeSource.create({
      data: {
        clientSiteId: site.id,
        kind: page.url ? 'URL' : 'NOTE',
        title: page.title.slice(0, 200),
        publicUrl: page.url ?? null,
        sourceUrl: page.url ?? null,
        mimeType: page.url ? 'text/html' : 'text/plain',
        sizeBytes: Buffer.byteLength(page.text),
        content: page.text,
        contentHash,
        fetchedAt: page.url ? new Date() : null,
      },
    })
  }
  if (
    feed &&
    !(await db.knowledgeSource.findFirst({
      where: { clientSiteId: site.id, kind: 'FEED', sourceUrl: feed, deletedAt: null },
    }))
  )
    await db.knowledgeSource.create({
      data: {
        clientSiteId: site.id,
        kind: 'FEED',
        title: 'Product feed',
        sourceUrl: feed,
        currency,
        language: 'cs',
        content: '',
        contentHash: createHash('sha256').update(feed).digest('hex'),
      },
    })
  const { indexKnowledgeSource } = await import('../../server/utils/knowledge/indexing')
  const pending = await db.knowledgeSource.findMany({
    where: { clientSiteId: site.id, deletedAt: null, status: { not: 'INDEXED' } },
    select: { id: true },
  })
  for (const { id } of pending) await withDatabase(db, () => indexKnowledgeSource(id))
  const left = await db.knowledgeSource.count({
    where: { clientSiteId: site.id, deletedAt: null, status: { not: 'INDEXED' } },
  })
  if (left) throw new Error(`${left} pages of eval site ${slug} did not index`)
  return site.id as string
}

const withSite = async <T>(slug: string, run: (clientSiteId: string, db: any) => Promise<T>) => {
  const { createDatabaseClient } = await import('../../server/utils/database')
  const db = createDatabaseClient()
  try {
    vi.stubGlobal('logAction', async () => {})
    if (!ready.has(slug)) ready.set(slug, seed(slug, db))
    const clientSiteId = await ready.get(slug)!
    return await withDatabase(db, () => run(clientSiteId, db))
  } finally {
    await (db as { $disconnect?: () => Promise<void> }).$disconnect?.()
  }
}

/**
 * A site as a tenant of the local database for a whole run: `prisma` is that database from here on, so the
 * pipeline reads the tenant, its knowledge and its voice the way production does. The caller disconnects.
 */
export const openSite = async (slug: string) => {
  const { createDatabaseClient } = await import('../../server/utils/database')
  const db = createDatabaseClient()
  vi.stubGlobal('logAction', async () => {})
  vi.stubGlobal('prisma', db)
  if (!ready.has(slug)) ready.set(slug, seed(slug, db))
  return { id: await ready.get(slug)!, db }
}

/** What production's `retrieveKnowledge` returns for this topic on the locally indexed site. */
export const retrieveSiteKnowledge = (slug: string, topic: string, assignment = true) =>
  withSite(slug, async (clientSiteId) => {
    const { retrieveKnowledge } = await import('../../server/utils/knowledge/retrieve')
    return retrieveKnowledge(clientSiteId, topic, { track: false, language: 'cs', assignment })
  })

const voices = new Map<string, Promise<unknown>>()

/** The voice profile production reads from the same pages: one paid reading per site, then the stored one. */
export const siteVoice = (slug: string) => {
  if (!voices.has(slug))
    voices.set(
      slug,
      withSite(slug, async (id, db) => {
        const site = await db.clientSite.findUniqueOrThrow({
          where: { id },
          select: { id: true, voiceProfile: true, voiceProfileAt: true },
        })
        const { voiceProfileFor } = await import('../../server/utils/ai/voiceProfile')
        vi.stubGlobal('withAiSpend', (_site: string, call: () => unknown) => call())
        // Production writes the article without samples when the reading fails; an eval of the samples must not.
        vi.stubGlobal('logger', {
          error: async (message: string, meta: { error?: string }) => {
            throw new Error(`${message}: ${meta.error}`)
          },
        })
        return voiceProfileFor(site)
      }),
    )
  return voices.get(slug)!
}
