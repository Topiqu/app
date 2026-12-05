// A prose case with `site` gets its first-party knowledge from the real retrieval over a locally indexed
// copy of that site, not from a hand-written fixture: the writer then sees what production would hand it.
// Pages and the cases that use them live in tests/eval/.local (gitignored), since they are real shops' content.
import { vi } from 'vitest'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

type Page = { url: string; title: string; text: string }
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
  // Either the pages alone, or the pages with the shop's product feed, as a tenant with products has it.
  const stored = JSON.parse(readFileSync(file, 'utf8')) as Page[] | { feed?: string; currency?: string; pages: Page[] }
  const { pages, feed, currency = 'CZK' } = Array.isArray(stored) ? { pages: stored, feed: undefined } : stored
  const domain = `${slug}.eval.local`
  const site =
    (await db.clientSite.findUnique({ where: { domain }, select: { id: true } })) ??
    (await db.clientSite.create({
      data: { name: `Eval ${slug}`, domain, plan: 'PREMIUM', language: 'cs' },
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
        kind: 'URL',
        title: page.title.slice(0, 200),
        publicUrl: page.url,
        sourceUrl: page.url,
        mimeType: 'text/html',
        sizeBytes: Buffer.byteLength(page.text),
        content: page.text,
        contentHash,
        fetchedAt: new Date(),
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

/** What production's `retrieveKnowledge` returns for this topic on the locally indexed site. */
export const retrieveSiteKnowledge = async (slug: string, topic: string) => {
  const { createDatabaseClient } = await import('../../server/utils/database')
  const db = createDatabaseClient()
  try {
    vi.stubGlobal('logAction', async () => {})
    if (!ready.has(slug)) ready.set(slug, seed(slug, db))
    const clientSiteId = await ready.get(slug)!
    const { retrieveKnowledge } = await import('../../server/utils/knowledge/retrieve')
    return await withDatabase(db, () => retrieveKnowledge(clientSiteId, topic, { track: false, language: 'cs' }))
  } finally {
    await (db as { $disconnect?: () => Promise<void> }).$disconnect?.()
  }
}
