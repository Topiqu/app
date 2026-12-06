import type { ExternalPublicationImportStatus, Language } from '~~/generated/zenstack/models'

import { randomUUID } from 'node:crypto'
import { DbNull } from '@zenstackhq/orm'
import { normalizeFactCheckUrl } from '~~/shared/utils/articleFactCheck'
import { EXTERNAL_PUBLICATION_LIMIT } from '~~/shared/utils/externalPublications'

import type { DatabaseTransaction } from '../database'

export const extractExternalPublication = async (input: string) => {
  const url = normalizeFactCheckUrl(await assertCitableUrl(input))
  const host = new URL(url).hostname.replace(/^www\./, '')
  const extracted = await extractKnowledgeUrl(url, {
    htmlOnly: true,
    maxBytes: 600_000,
    maxCharacters: 4_000,
    allowUrl: (target) => target.hostname.replace(/^www\./, '') === host,
  })
  const title = extracted.title?.trim().slice(0, 255)
  if (!title) throw createError({ statusCode: 422 })
  return { url, title, excerpt: extracted.content.slice(0, 500), fetchedAt: new Date() }
}

/** Caller holds the site row lock. Both direct and queued imports obey the same cap and dedupe. */
export const storeExternalPublication = async (
  tx: Pick<DatabaseTransaction, 'externalPublication'>,
  clientSiteId: string,
  language: Language,
  { url, ...data }: Awaited<ReturnType<typeof extractExternalPublication>>,
) => {
  const where = { clientSiteId_url_language: { clientSiteId, url, language } }
  const old = await tx.externalPublication.findUnique({ where, select: { id: true, title: true, excerpt: true } })
  if (!old && (await tx.externalPublication.count({ where: { clientSiteId } })) >= EXTERNAL_PUBLICATION_LIMIT)
    throw createError({ statusCode: 409, data: { code: 'KNOWLEDGE_QUOTA' } })
  return tx.externalPublication.upsert({
    where,
    create: { clientSiteId, url, language, ...data },
    update: {
      ...data,
      ...(old && (old.title !== data.title || old.excerpt !== data.excerpt) ? { coverage: DbNull } : {}),
    },
    select: { id: true, url: true, title: true, language: true, fetchedAt: true },
  })
}

const LEASE_MS = 45_000
const runnable = (now: Date) => ({
  status: { in: ['PENDING', 'PROCESSING'] as ExternalPublicationImportStatus[] },
  OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
})
const jobSelect = {
  id: true,
  clientSiteId: true,
  language: true,
  urls: true,
  cursor: true,
  imported: true,
  failedUrls: true,
  status: true,
  errorCode: true,
} as const

export const externalImportView = (clientSiteId: string) =>
  prisma.externalPublicationImport.findUnique({ where: { clientSiteId }, select: jobSelect })

export const enqueueExternalImport = (clientSiteId: string, language: Language, urls: string[]) =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ClientSite" WHERE id = ${clientSiteId} FOR UPDATE`
    const existing = await tx.externalPublicationImport.findUnique({
      where: { clientSiteId },
      select: { status: true },
    })
    if (existing && ['PENDING', 'PROCESSING'].includes(existing.status)) throw createError({ statusCode: 409 })
    // Reset an inactive row with a new id: a stale lease can never own the replacement job.
    const data = {
      id: randomUUID(),
      language,
      urls,
      cursor: 0,
      imported: 0,
      failedUrls: [],
      status: 'PENDING' as const,
      errorCode: null,
      leaseToken: null,
      leaseUntil: null,
      createdAt: new Date(),
    }
    return tx.externalPublicationImport.upsert({
      where: { clientSiteId },
      create: { clientSiteId, ...data },
      update: data,
      select: jobSelect,
    })
  })

export const stopExternalImport = (clientSiteId: string, id: string) =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ClientSite" WHERE id = ${clientSiteId} FOR UPDATE`
    await tx.externalPublicationImport.updateMany({
      where: { id, clientSiteId, status: { in: ['PENDING', 'PROCESSING'] } },
      data: { status: 'STOPPED', leaseToken: null, leaseUntil: null },
    })
    return tx.externalPublicationImport.findUnique({ where: { clientSiteId }, select: jobSelect })
  })

export const processExternalImport = async (id: string) => {
  const token = randomUUID()
  const now = new Date()
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('external-publication-import-claim'))`
    if ((await tx.externalPublicationImport.count({ where: { status: 'PROCESSING', leaseUntil: { gt: now } } })) >= 3)
      return false
    const result = await tx.externalPublicationImport.updateMany({
      where: { id, ...runnable(now) },
      data: { status: 'PROCESSING', leaseToken: token, leaseUntil: new Date(Date.now() + LEASE_MS) },
    })
    return result.count === 1
  })
  if (!claimed) return false
  const job = await prisma.externalPublicationImport.findFirst({ where: { id, leaseToken: token }, select: jobSelect })
  if (!job) return false
  const finish = (status: 'DONE' | 'PENDING' | 'STOPPED', errorCode?: string) =>
    prisma.externalPublicationImport.updateMany({
      where: { id, leaseToken: token },
      data: {
        status,
        errorCode: errorCode ?? null,
        leaseToken: null,
        leaseUntil: null,
      },
    })
  try {
    await requireAiPlan(job.clientSiteId, 'Keyword plan requires an AI plan')
    const started = Date.now()
    // A bounded chunk; scheduled drain reclaims pending or abandoned leases.
    for (
      let cursor = job.cursor;
      cursor < job.urls.length && Date.now() - started < 30_000 && cursor < job.cursor + 20;
      cursor++
    ) {
      const active = await prisma.externalPublicationImport.updateMany({
        where: { id, leaseToken: token, status: 'PROCESSING' },
        data: { leaseUntil: new Date(Date.now() + LEASE_MS) },
      })
      if (!active.count) return false
      if (
        !(await consumeRateLimit(
          `knowledge:publication-import:site:${job.clientSiteId}`,
          EXTERNAL_PUBLICATION_LIMIT,
          3600,
        ))
      ) {
        await finish('STOPPED', 'RATE_LIMITED')
        return false
      }
      const url = job.urls[cursor]!
      let page: Awaited<ReturnType<typeof extractExternalPublication>> | null = null
      try {
        page = await extractExternalPublication(url)
      } catch {
        // Page failures are independent. Preserve the URL for an explicit partial retry.
      }
      const advanced = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "ClientSite" WHERE id = ${job.clientSiteId} FOR UPDATE`
        const current = await tx.externalPublicationImport.findFirst({
          where: { id, clientSiteId: job.clientSiteId, leaseToken: token, status: 'PROCESSING', cursor },
          select: { id: true, failedUrls: true },
        })
        if (!current) return false
        // A lease can be reclaimed while extraction is in flight; acquire the job row through
        // a conditional update before storing the page. Progress and storage commit together.
        const progress = await tx.externalPublicationImport.updateMany({
          where: { id, leaseToken: token, status: 'PROCESSING', cursor },
          data: {
            cursor: { increment: 1 },
            ...(page ? { imported: { increment: 1 } } : { failedUrls: [...current.failedUrls, url] }),
          },
        })
        if (!progress.count) return false
        if (page) await storeExternalPublication(tx, job.clientSiteId, job.language, page)
        return true
      })
      if (!advanced) return false
    }
    const current = await prisma.externalPublicationImport.findFirst({
      where: { id, leaseToken: token },
      select: { cursor: true },
    })
    if (current) await finish(current.cursor === job.urls.length ? 'DONE' : 'PENDING')
    return true
  } catch (error) {
    const code = (error as { statusCode?: number })?.statusCode === 409 ? 'KNOWLEDGE_QUOTA' : 'OPERATION_FAILED'
    await finish('STOPPED', code)
    if (code !== 'KNOWLEDGE_QUOTA')
      await reportCaughtError('External publication import stopped', error, { clientSiteId: job.clientSiteId })
    return false
  }
}

export const kickExternalImport = (id: string) => {
  void processExternalImport(id).catch((error: unknown) =>
    reportCaughtError('External publication import kick failed', error, { id }),
  )
}

export const drainExternalImports = async () => {
  const jobs = await prisma.externalPublicationImport.findMany({
    where: runnable(new Date()),
    orderBy: { createdAt: 'asc' },
    select: { id: true },
    take: 3,
  })
  await Promise.all(jobs.map((job) => processExternalImport(job.id)))
  return { checked: jobs.length }
}
