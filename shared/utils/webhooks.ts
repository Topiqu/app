export const WEBHOOK_EVENTS = [
  'ARTICLE_PUBLISHED',
  'ARTICLE_UPDATED',
  'ARTICLE_UNPUBLISHED',
  'ARTICLE_DELETED',
  'ARTICLE_SCHEDULED',
  'ARTICLE_HELD',
  'TRANSLATION_PUBLISHED',
  'TRANSLATION_UPDATED',
  'TRANSLATION_UNPUBLISHED',
  'COMMENT_CREATED',
  'GENERATION_SUCCEEDED',
  'GENERATION_FAILED',
  'CREDITS_LOW',
] as const
export type WebhookEventCode = (typeof WEBHOOK_EVENTS)[number]
export type ArticleWebhookEvent = Extract<WebhookEventCode, `ARTICLE_${string}`>
export type TranslationWebhookEvent = Extract<WebhookEventCode, `TRANSLATION_${string}`>

/** Families an endpoint can subscribe to as a whole (`article.*`), so events added later reach it too. */
export const WEBHOOK_EVENT_GROUPS = ['article', 'translation', 'comment', 'generation', 'credits'] as const
export type WebhookEventGroup = (typeof WEBHOOK_EVENT_GROUPS)[number]
export const ALL_EVENTS_GROUP = '*'

export const MAX_WEBHOOKS = 5

/** The `type` a receiver switches on: `ARTICLE_PUBLISHED` → `article.published`. */
export const webhookEventType = (event: WebhookEventCode) => event.toLowerCase().replace('_', '.')

export const webhookEventGroup = (event: WebhookEventCode) =>
  event.slice(0, event.indexOf('_')).toLowerCase() as WebhookEventGroup

/** `article.published` → `ARTICLE_PUBLISHED`; null for a name that is no event. */
export const webhookEventCode = (type: string): WebhookEventCode | null => {
  const code = type.trim().toUpperCase().replace('.', '_')
  return (WEBHOOK_EVENTS as readonly string[]).includes(code) ? (code as WebhookEventCode) : null
}

/**
 * Splits `article.published`, `article.*` and `*` into concrete events and whole families. Returns null when a
 * selector names nothing, so the caller can answer 400 rather than silently drop it.
 */
export const parseEventSelectors = (selectors: readonly string[]) => {
  const events = new Set<WebhookEventCode>()
  const groups = new Set<string>()
  for (const raw of selectors) {
    const selector = raw.trim().toLowerCase()
    if (selector === ALL_EVENTS_GROUP) groups.add(ALL_EVENTS_GROUP)
    else if (selector.endsWith('.*')) {
      const group = selector.slice(0, -2)
      if (!(WEBHOOK_EVENT_GROUPS as readonly string[]).includes(group)) return null
      groups.add(group)
    } else {
      const event = webhookEventCode(selector)
      if (!event) return null
      events.add(event)
    }
  }
  return { events: [...events], groups: [...groups] }
}

export const webhookReceives = (
  webhook: { events: readonly string[]; eventGroups: readonly string[] },
  event: WebhookEventCode,
) =>
  webhook.events.includes(event) ||
  webhook.eventGroups.includes(ALL_EVENTS_GROUP) ||
  webhook.eventGroups.includes(webhookEventGroup(event))

/** Every concrete event a selector list covers, for filtering the feed. */
export const expandEventSelectors = (selection: { events: readonly WebhookEventCode[]; groups: readonly string[] }) =>
  WEBHOOK_EVENTS.filter((event) => webhookReceives({ events: selection.events, eventGroups: selection.groups }, event))

/** Shape check only; the server also resolves the host and refuses private addresses. */
export const webhookUrlError = (value: string): 'invalid' | 'https' | 'host' | null => {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return 'invalid'
  }
  if (url.protocol !== 'https:') return 'https'
  if (url.username || url.password || url.port || value.length > 2048) return 'invalid'
  const host = url.hostname
  const isIp = host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)
  if (!host.includes('.') || isIp || /(^|\.)(localhost|local|internal|home|test|invalid|example)$/i.test(host))
    return 'host'
  return null
}
