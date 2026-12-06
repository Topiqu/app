import type { H3Event } from 'h3'
import type {
  ArticleFactCheckInput,
  ArticleFactCheckResult,
  FactCheckRevision,
  FactCheckHistoryEntry,
} from '~~/shared/types/articleFactCheck'

import { articleFactCheckSnapshot } from '~~/shared/utils/articleFactCheck'

const HISTORY_LIMIT = 50

/** The active tenant and the existing editor's own/others permission, not an ID supplied by the browser. */
export const requireFactCheckArticle = async (event: H3Event, id: string) => {
  const access = await requireArticleAccess(event, id)
  if (
    access.article.clientSiteId !== access.user.clientSiteId ||
    !(await prisma.article.findFirst({
      where: { id, clientSiteId: access.user.clientSiteId, deletedAt: null },
      select: { id: true },
    }))
  )
    throw createError({ statusCode: 404, data: { code: 'NOT_FOUND' } })
  await requireTenantScope(event, 'AI_USE', access.user.clientSiteId)
  return access
}

export const savedFactCheckInput = async (
  event: H3Event,
  revision: FactCheckRevision,
  input: ArticleFactCheckInput,
) => {
  const { user } = await requireFactCheckArticle(event, revision.articleId)
  const saved = await prisma.article.findFirst({
    where: {
      id: revision.articleId,
      clientSiteId: user.clientSiteId,
      deletedAt: null,
      editVersion: revision.editVersion,
    },
    select: { title: true, excerpt: true, content: true, sources: true, language: true },
  })
  if (!saved) return null
  const submitted = { ...input, content: sanitizeHtml(input.content) }
  // Check the saved, server-sanitised version, not a caller's claimed version or extra content.
  return articleFactCheckSnapshot(submitted) === articleFactCheckSnapshot(saved) ? saved : null
}

export const factCheckEntry = (row: { id: string; editVersion: number; analyzedAt: Date }): FactCheckHistoryEntry => ({
  id: row.id,
  editVersion: row.editVersion,
  analyzedAt: row.analyzedAt.toISOString(),
})

export const saveFactCheckReport = async (
  tenantId: string,
  revision: FactCheckRevision,
  result: ArticleFactCheckResult,
) =>
  prisma.$transaction(async (tx) => {
    // A concurrent edit may have advanced the article; the checked revision was already verified
    // before the provider call. Its evidence belongs to that historical version, not the new one.
    const [article] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Article"
    WHERE id = ${revision.articleId} AND "clientSiteId" = ${tenantId}
      AND "deletedAt" IS NULL AND "editVersion" >= ${revision.editVersion} FOR UPDATE`
    if (!article) return null
    const row = await tx.articleFactCheck.create({
      data: {
        articleId: article.id,
        editVersion: revision.editVersion,
        analyzedAt: new Date(result.analyzedAt),
        hasKnowledge: result.sources.some((source) => Boolean(source.knowledge)),
        result: JSON.parse(JSON.stringify(result)),
      },
      select: { id: true, editVersion: true, analyzedAt: true },
    })
    const older = await tx.articleFactCheck.findMany({
      where: { articleId: article.id },
      orderBy: [{ analyzedAt: 'desc' }, { id: 'desc' }],
      skip: HISTORY_LIMIT,
      select: { id: true },
    })
    if (older.length)
      await tx.articleFactCheck.deleteMany({
        where: { articleId: article.id, id: { in: older.map((entry) => entry.id) } },
      })
    return factCheckEntry(row)
  })

export const readFactCheckHistory = async (event: H3Event, articleId: string, requestedId?: string) => {
  const { membership } = await requireFactCheckArticle(event, articleId)
  const where = { articleId, ...(!hasTenantScope(membership, 'TENANT_SETTINGS') ? { hasKnowledge: false } : {}) }
  const entries = await prisma.articleFactCheck.findMany({
    where,
    orderBy: [{ analyzedAt: 'desc' }, { id: 'desc' }],
    take: HISTORY_LIMIT,
    select: { id: true, editVersion: true, analyzedAt: true },
  })
  const selected = requestedId ? entries.find((row) => row.id === requestedId) : entries[0]
  if (requestedId && !selected) throw createError({ statusCode: 404, data: { code: 'NOT_FOUND' } })
  const row = selected
    ? await prisma.articleFactCheck.findFirst({
        where: { ...where, id: selected.id },
        select: { id: true, editVersion: true, analyzedAt: true, result: true },
      })
    : null
  return {
    entries: entries.map(factCheckEntry),
    report: row ? { ...(row.result as unknown as ArticleFactCheckResult), saved: factCheckEntry(row) } : null,
  }
}
