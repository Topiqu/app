import { randomBytes } from 'node:crypto'

/** The feed answers this far back; an older cursor gets 410 and the consumer resynchronizes. */
export const EVENT_RETENTION_DAYS = 90
export const EVENT_PAGE_MAX = 100
/** A writer that died between its commit and the fan-out leaves the event to `webhook-deliver`. */
const STRANDED_AFTER_MS = 60_000
/** An event whose payload keeps failing is given up after a day, so it cannot hold back the ones behind it. */
const ABANDON_AFTER_MS = 86_400_000
const REPLAY_LIMIT = 500

type RawWriter = { $executeRaw: (query: TemplateStringsArray, ...values: any[]) => Promise<unknown> }

export type EventInput = {
  type: WebhookEventCode
  clientSiteId: string
  subjectId?: string | null
  data: Record<string, unknown>
}

type StoredEvent = {
  id: string
  clientSiteId: string
  type: WebhookEventCode
  subjectId: string | null
  data: unknown
  createdAt: Date
}

export const newEventId = () => `evt_${randomBytes(15).toString('base64url')}`

/** Webhook bodies and feed items share it, so a receiver dedupes both channels on `id`. */
export const eventEnvelope = (event: Pick<StoredEvent, 'id' | 'type' | 'createdAt'>, data: unknown) => ({
  id: event.id,
  type: webhookEventType(event.type),
  createdAt: event.createdAt.toISOString(),
  apiVersion: 1,
  data,
})

/**
 * Raw SQL, so it also runs inside a policy-enhanced transaction (the model has no policies). Call it in the
 * writer's transaction where there is one: a committed change then always has its event.
 */
export const recordEvent = async (db: RawWriter, input: EventInput) => {
  const id = newEventId()
  await db.$executeRaw`
    INSERT INTO "ApiEvent" ("id", "clientSiteId", "type", "subjectId", "data", "createdAt")
    VALUES (${id}, ${input.clientSiteId}, ${input.type}::"WebhookEvent", ${input.subjectId ?? null}, ${JSON.stringify(input.data)}::jsonb, now())
  `
  return id
}

type ArticleRef = {
  id: string
  clientSiteId: string
  slug?: string | null
  language?: string | null
  status?: string | null
  releaseAt?: Date | null
}

/** Identity only: the feed is thin, a consumer reads the current state through the API. */
export const articleEvent = (
  type: ArticleWebhookEvent,
  article: ArticleRef,
  extra: Record<string, unknown> = {},
): EventInput => ({
  type,
  clientSiteId: article.clientSiteId,
  subjectId: article.id,
  data: {
    article: {
      id: article.id,
      slug: article.slug ?? null,
      language: article.language ?? null,
      status: article.status ?? null,
      ...(type === 'ARTICLE_SCHEDULED' ? { releaseAt: article.releaseAt?.toISOString() ?? null } : {}),
    },
    ...extra,
  },
})

/** What an edit means to a receiver; a draft edit that does not (re)schedule it means nothing. */
export const articleUpdateEvent = (
  previous: { status: string; releaseAt: Date | null },
  next: { status: string; releaseAt: Date | null },
): ArticleWebhookEvent | null => {
  const was = previous.status === 'published'
  const is = next.status === 'published'
  if (is) return was ? 'ARTICLE_UPDATED' : 'ARTICLE_PUBLISHED'
  if (was) return 'ARTICLE_UNPUBLISHED'
  return next.releaseAt && next.releaseAt.getTime() !== previous.releaseAt?.getTime() ? 'ARTICLE_SCHEDULED' : null
}

export const ARTICLE_CHANGES = ['content', 'slug', 'media', 'tags', 'series', 'translations', 'other'] as const

/** `changes` on `article.updated`, so a receiver can skip a re-render; `other` covers settings such as comments. */
export const articleChanges = (
  previous: {
    imageUrl: string | null
    coverMediaId: string | null
    articleSeriesId: string | null
    seriesOrder: number | null
  },
  data: Record<string, unknown>,
  { textChanged, slugChanged, tagsChanged }: { textChanged: boolean; slugChanged: boolean; tagsChanged: boolean },
) => {
  const differs = (field: keyof typeof previous) => field in data && data[field] !== previous[field]
  const changes: (typeof ARTICLE_CHANGES)[number][] = [
    ...(textChanged ? (['content'] as const) : []),
    ...(slugChanged ? (['slug'] as const) : []),
    ...(differs('imageUrl') || differs('coverMediaId') ? (['media'] as const) : []),
    ...(tagsChanged ? (['tags'] as const) : []),
    ...(differs('articleSeriesId') || differs('seriesOrder') ? (['series'] as const) : []),
  ]
  return changes.length ? changes : ['other']
}

export const translationEvent = (
  type: TranslationWebhookEvent,
  translation: { id: string; articleId: string; clientSiteId: string; language: string; slug: string | null },
): EventInput => ({
  type,
  clientSiteId: translation.clientSiteId,
  subjectId: translation.id,
  data: {
    translation: {
      id: translation.id,
      articleId: translation.articleId,
      language: translation.language,
      slug: translation.slug,
    },
  },
})

const report = (message: string, error: unknown, context: Record<string, unknown>) =>
  reportCaughtError(message, error, context).catch(() => console.error(`[events] ${message}:`, error))

/** Best-effort like follower notifications: recording or sending never fails the write that caused it. */
export const emitEvent = async (input: EventInput) => {
  try {
    await fanOutEvent(await recordEvent(prisma, input))
  } catch (error) {
    await report('Event could not be recorded', error, { clientSiteId: input.clientSiteId, type: input.type })
  }
}

/** Loads the identity a caller did not have at hand; a deleted article must pass its own. */
export const emitArticleEvent = async (
  type: ArticleWebhookEvent,
  ref: ArticleRef,
  extra: Record<string, unknown> = {},
) => {
  const article =
    ref.slug && ref.language && ref.status
      ? ref
      : ((await prisma.article
          .findFirst({
            where: { id: ref.id, clientSiteId: ref.clientSiteId },
            select: { id: true, clientSiteId: true, slug: true, language: true, status: true, releaseAt: true },
          })
          .catch(() => null)) ?? ref)
  await emitEvent(articleEvent(type, article, extra))
}

/** `article.updated` for a published source too: its `availableTranslations` changed whenever one appears or goes. */
export const translationChangeEvent = (previous: string | null, next: string | null): TranslationWebhookEvent | null =>
  next === 'PUBLISHED'
    ? previous === 'PUBLISHED'
      ? 'TRANSLATION_UPDATED'
      : 'TRANSLATION_PUBLISHED'
    : previous === 'PUBLISHED'
      ? 'TRANSLATION_UNPUBLISHED'
      : null

export const emitTranslationChange = async (
  type: TranslationWebhookEvent | null,
  translation: { id: string; articleId: string; clientSiteId: string; language: string; slug: string | null },
) => {
  if (!type) return
  await emitEvent(translationEvent(type, translation))
  if (type === 'TRANSLATION_UPDATED') return
  const source = await prisma.article
    .findFirst({
      where: {
        id: translation.articleId,
        clientSiteId: translation.clientSiteId,
        status: 'published',
        deletedAt: null,
      },
      select: { id: true, clientSiteId: true, slug: true, language: true, status: true },
    })
    .catch(() => null)
  if (source) await emitEvent(articleEvent('ARTICLE_UPDATED', source, { changes: ['translations'] }))
}

export const fanOutEvents = async (ids: readonly string[]) => {
  for (const id of ids) await fanOutEvent(id)
}

const loadEvent = async (id: string) => {
  const [event] = await prisma.$queryRaw<StoredEvent[]>`
    SELECT "id", "clientSiteId", "type"::text AS "type", "subjectId", "data", "createdAt"
    FROM "ApiEvent" WHERE "id" = ${id}
  `
  return event ?? null
}

const receivingWebhooks = (event: Pick<StoredEvent, 'clientSiteId' | 'type'>) =>
  prisma.webhook.findMany({
    where: {
      clientSiteId: event.clientSiteId,
      active: true,
      deletedAt: null,
      clientSite: { plan: { not: 'BASIC' } },
      OR: [
        { events: { has: event.type } },
        { eventGroups: { hasSome: [webhookEventGroup(event.type), ALL_EVENTS_GROUP] } },
      ],
    },
    select: { id: true },
  })

/**
 * Creates one delivery per subscribed endpoint, with the payload as it is now. The guarded update is the claim,
 * in the same transaction as the deliveries: the immediate call and the task's sweep never both send.
 */
export const fanOutEvent = async (id: string) => {
  try {
    const event = await loadEvent(id)
    if (!event) return
    const webhooks = await receivingWebhooks(event)
    const data = webhooks.length ? await loadEventPayload(event) : null
    const created = await prisma.$transaction(async (tx) => {
      const claimed = await tx.apiEvent.updateMany({
        where: { id, fannedOutAt: null },
        data: { fannedOutAt: new Date() },
      })
      if (!claimed.count || !data) return 0
      const payload = JSON.parse(JSON.stringify(eventEnvelope(event, data)))
      await tx.webhookDelivery.createMany({
        data: webhooks.map((webhook) => ({
          webhookId: webhook.id,
          clientSiteId: event.clientSiteId,
          event: event.type,
          eventId: event.id,
          payload,
        })),
      })
      return webhooks.length
    })
    // The task retries whatever this first attempt leaves behind.
    if (created) deliverDueWebhooks().catch((error) => console.error('[webhooks] Immediate delivery failed:', error))
  } catch (error) {
    await report('Event fan-out failed', error, { eventId: id })
  }
}

/** Events whose writer committed but never fanned out (crash, deploy). */
export const fanOutStrandedEvents = async (now = new Date(), limit = 100) => {
  const abandoned = await prisma.apiEvent.updateMany({
    where: { fannedOutAt: null, createdAt: { lt: new Date(now.getTime() - ABANDON_AFTER_MS) } },
    data: { fannedOutAt: now },
  })
  if (abandoned.count)
    await report('Events abandoned without webhook deliveries', new Error('EVENT_FAN_OUT_ABANDONED'), {
      count: abandoned.count,
    })
  const stranded = await prisma.apiEvent.findMany({
    where: { fannedOutAt: null, createdAt: { lt: new Date(now.getTime() - STRANDED_AFTER_MS) } },
    orderBy: { seq: 'asc' },
    take: limit,
    select: { id: true },
  })
  await fanOutEvents(stranded.map(({ id }) => id))
  return stranded.length
}

/** Each blog keeps its newest event, so the cursor of a consumer that is caught up stays valid on a quiet blog. */
export const pruneEvents = async (now = new Date()) =>
  Number(
    await prisma.$executeRaw`
      DELETE FROM "ApiEvent"
      WHERE "createdAt" < ${new Date(now.getTime() - EVENT_RETENTION_DAYS * 86_400_000)}
        AND "seq" NOT IN (
          SELECT DISTINCT ON ("clientSiteId") "seq" FROM "ApiEvent" ORDER BY "clientSiteId", "xid" DESC, "seq" DESC
        )
    `,
  )

const draftIdentity = { id: true, slug: true, language: true, status: true, title: true, releaseAt: true } as const

const loadArticle = async (clientSiteId: string, id: string) => {
  const row = await prisma.article.findFirst({
    where: { id, clientSiteId, status: 'published', deletedAt: null },
    select: { ...externalArticleSelect, clientSite: { select: { domain: true, language: true } } },
  })
  if (!row) return null
  const { clientSite, ...article } = row
  const { tags, translations, ...presented } = withRevision(article)
  return {
    ...presented,
    tags: tags.map(({ tag }) => tag),
    availableTranslations: translations,
    url: externalArticleUrl(clientSite.domain, article.language, article.slug),
  }
}

const loadTranslation = async (clientSiteId: string, id: string) => {
  const row = await prisma.articleTranslation.findFirst({
    where: { id, clientSiteId, status: 'PUBLISHED', deletedAt: null },
    select: {
      ...externalTranslationSelect,
      article: {
        select: {
          ...externalArticleSelect,
          status: true,
          deletedAt: true,
          clientSite: { select: { domain: true } },
        },
      },
    },
  })
  if (!row || row.article.status !== 'published' || row.article.deletedAt) return null
  const { article, ...translation } = row
  const { clientSite, status: _status, deletedAt: _deletedAt, ...source } = article
  const { tags, translations, ...presented } = withRevision(localizeExternalArticle(source, translation))
  return {
    translation: {
      ...presented,
      tags: tags.map(({ tag }) => tag),
      availableTranslations: translations,
      url: externalArticleUrl(clientSite.domain, presented.language, presented.slug),
    },
    article: { id: source.id },
  }
}

const loadComment = async (clientSiteId: string, id: string) => {
  const comment = await prisma.comment.findFirst({
    where: { id, deletedAt: null, article: { clientSiteId } },
    select: {
      id: true,
      content: true,
      gifUrl: true,
      parentId: true,
      createdAt: true,
      user: { select: { username: true, avatarUrl: true } },
      article: {
        select: { id: true, slug: true, language: true, title: true, clientSite: { select: { domain: true } } },
      },
    },
  })
  if (!comment) return null
  const { article, user, ...rest } = comment
  return {
    comment: { ...rest, createdAt: rest.createdAt.toISOString(), author: user },
    article: {
      id: article.id,
      slug: article.slug,
      language: article.language,
      title: article.title,
      url: externalArticleUrl(article.clientSite.domain, article.language, article.slug),
    },
  }
}

const loadGeneration = async (clientSiteId: string, id: string) => {
  const row = await prisma.apiGeneration.findFirst({ where: { id, clientSiteId }, select: API_GENERATION_VIEW })
  if (!row) return null
  // A finished article is a draft, so only its identity is sent; the full draft is read with a WRITE key.
  const found = row.articleId
    ? await prisma.article.findFirst({
        where: { id: row.articleId, clientSiteId },
        select: {
          id: true,
          title: true,
          slug: true,
          status: true,
          language: true,
          editVersion: true,
          releaseHold: true,
        },
      })
    : null
  const { releaseHold, ...article } = found ?? {}
  return { generation: serializeApiGeneration(row, apiGenerationHold(releaseHold)), article: found ? article : null }
}

/**
 * What a webhook carries: the current state for live content, the stored identity for removals. Null skips
 * the delivery, e.g. a `published` event whose article was unpublished before the fan-out; that later event
 * follows anyway.
 */
export const loadEventPayload = async (event: Pick<StoredEvent, 'clientSiteId' | 'type' | 'subjectId' | 'data'>) => {
  const { clientSiteId, subjectId, data } = event
  if (!subjectId) return data
  switch (event.type) {
    case 'ARTICLE_PUBLISHED':
    case 'ARTICLE_UPDATED': {
      const article = await loadArticle(clientSiteId, subjectId)
      const { changes } = (data ?? {}) as { changes?: string[] }
      return article ? { article, ...(changes ? { changes } : {}) } : null
    }
    case 'ARTICLE_SCHEDULED':
    case 'ARTICLE_HELD': {
      const found = await prisma.article.findFirst({
        where: { id: subjectId, clientSiteId, deletedAt: null, status: 'draft' },
        select: { ...draftIdentity, editVersion: true, releaseHold: true },
      })
      if (!found) return null
      const { releaseHold, ...article } = found
      return {
        article: { ...article, releaseAt: article.releaseAt?.toISOString() ?? null },
        ...(event.type === 'ARTICLE_HELD' ? { hold: apiGenerationHold(releaseHold) } : {}),
      }
    }
    case 'TRANSLATION_PUBLISHED':
    case 'TRANSLATION_UPDATED':
      return loadTranslation(clientSiteId, subjectId)
    case 'COMMENT_CREATED':
      return loadComment(clientSiteId, subjectId)
    case 'GENERATION_SUCCEEDED':
    case 'GENERATION_FAILED':
      return loadGeneration(clientSiteId, subjectId)
    default:
      return data
  }
}

/**
 * What each key scope reads in the feed. Drafts, generations and the credit balance stay with the scopes that
 * read them elsewhere; READ is the key a public plugin install holds.
 */
export const FEED_SCOPE_EVENTS = {
  READ: [
    'ARTICLE_PUBLISHED',
    'ARTICLE_UPDATED',
    'ARTICLE_UNPUBLISHED',
    'ARTICLE_DELETED',
    'TRANSLATION_PUBLISHED',
    'TRANSLATION_UPDATED',
    'TRANSLATION_UNPUBLISHED',
    'COMMENT_CREATED',
  ],
  WRITE: ['ARTICLE_SCHEDULED', 'ARTICLE_HELD'],
  GENERATE: ['GENERATION_SUCCEEDED', 'GENERATION_FAILED', 'CREDITS_LOW'],
} as const satisfies Record<'READ' | 'WRITE' | 'GENERATE', readonly WebhookEventCode[]>

type FeedPosition = { xid: string; seq: string }

/**
 * A feed position, not an event id: an id a webhook delivered can sort after an event whose transaction had not
 * committed yet, and resuming from it would skip that event for good. Only positions the feed handed out are safe.
 */
export const encodeEventCursor = ({ xid, seq }: FeedPosition) =>
  `cur_${Buffer.from(`${xid}.${seq}`).toString('base64url')}`

export const decodeEventCursor = (cursor: string): FeedPosition | null => {
  const encoded = /^cur_([\w-]{1,64})$/.exec(cursor)?.[1]
  const [xid, seq, ...rest] = encoded ? Buffer.from(encoded, 'base64url').toString().split('.') : []
  return xid && seq && !rest.length && /^\d{1,20}$/.test(xid) && /^\d{1,19}$/.test(seq) ? { xid, seq } : null
}

const cursorExpired = () =>
  createError({
    statusCode: 410,
    message: `The cursor is unknown or older than ${EVENT_RETENTION_DAYS} days. Resynchronize from the article list.`,
    data: { code: 'CURSOR_EXPIRED' },
  })

/** `after` is the `next` of an earlier page; one whose event was pruned is expired, so the consumer resynchronizes. */
export const readEvents = async (
  clientSiteId: string,
  { after, types, limit }: { after?: string; types: readonly WebhookEventCode[]; limit: number },
) => {
  let cursor: FeedPosition | null = null
  if (after) {
    cursor = decodeEventCursor(after)
    if (!cursor) throw cursorExpired()
    const [row] = await prisma.$queryRaw<{ seq: string }[]>`
      SELECT "seq"::text AS "seq" FROM "ApiEvent"
      WHERE "seq" = ${cursor.seq}::bigint AND "xid" = ${cursor.xid}::xid8 AND "clientSiteId" = ${clientSiteId}
    `
    if (!row) throw cursorExpired()
  }
  // Only rows of transactions older than every running one: a transaction that took a lower sequence value
  // and commits later then still sorts after the cursor, so a consumer never skips it.
  const rows = await prisma.$queryRaw<(StoredEvent & FeedPosition)[]>`
    SELECT "id", "clientSiteId", "type"::text AS "type", "subjectId", "data", "createdAt",
      "xid"::text AS "xid", "seq"::text AS "seq"
    FROM "ApiEvent"
    WHERE "clientSiteId" = ${clientSiteId}
      AND "xid" < pg_snapshot_xmin(pg_current_snapshot())
      AND (${cursor?.xid ?? null}::xid8 IS NULL OR ("xid", "seq") > (${cursor?.xid ?? null}::xid8, ${cursor?.seq ?? null}::bigint))
      AND "type"::text = ANY(${[...types]}::text[])
    ORDER BY "xid", "seq"
    LIMIT ${limit + 1}
  `
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    data: page.map((event) => eventEnvelope(event, event.data)),
    next: last ? encodeEventCursor(last) : (after ?? null),
    hasMore: rows.length > limit,
  }
}

/**
 * Re-enabling an endpoint sends what it missed since its last successful delivery (never from before it existed),
 * newest state per event and at most `REPLAY_LIMIT`; receivers dedupe on the event `id`.
 */
export const replayMissedEvents = async (
  webhook: {
    id: string
    clientSiteId: string
    events: readonly string[]
    eventGroups: readonly string[]
    createdAt: Date
  },
  now = new Date(),
) => {
  const lastSuccess = await prisma.webhookDelivery.findFirst({
    where: { webhookId: webhook.id, status: 'SUCCEEDED' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  })
  const retained = new Date(now.getTime() - EVENT_RETENTION_DAYS * 86_400_000)
  const since = new Date(
    Math.max(lastSuccess?.createdAt.getTime() ?? 0, webhook.createdAt.getTime(), retained.getTime()),
  )
  const events = await prisma.apiEvent.findMany({
    where: { clientSiteId: webhook.clientSiteId, createdAt: { gt: since } },
    orderBy: { seq: 'asc' },
    take: REPLAY_LIMIT,
    select: { id: true, clientSiteId: true, type: true, subjectId: true, data: true, createdAt: true },
  })
  const relevant = events.filter((event) => webhookReceives(webhook, event.type))
  const covered = new Set(
    (
      await prisma.webhookDelivery.findMany({
        where: {
          webhookId: webhook.id,
          eventId: { in: relevant.map(({ id }) => id) },
          status: { in: ['PENDING', 'SENDING', 'SUCCEEDED'] },
        },
        select: { eventId: true },
      })
    ).map(({ eventId }) => eventId),
  )
  let replayed = 0
  for (const event of relevant) {
    if (covered.has(event.id)) continue
    const data = await loadEventPayload(event)
    if (!data) continue
    await prisma.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        clientSiteId: webhook.clientSiteId,
        event: event.type,
        eventId: event.id,
        payload: JSON.parse(JSON.stringify(eventEnvelope(event, data))),
      },
    })
    replayed++
  }
  if (replayed) deliverDueWebhooks().catch((error) => console.error('[webhooks] Replay delivery failed:', error))
  return { replayed, truncated: events.length === REPLAY_LIMIT }
}
