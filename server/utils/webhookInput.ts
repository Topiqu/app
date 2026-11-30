import { z } from 'zod'

export const webhookUrlSchema = z
  .string()
  .trim()
  .refine((url) => !webhookUrlError(url), 'Webhook URL must be a public HTTPS address')

/** Empty is fine when the endpoint subscribes to whole families instead (`eventGroups`). */
export const webhookEventsSchema = z
  .array(z.enum(WEBHOOK_EVENTS))
  .max(WEBHOOK_EVENTS.length)
  .transform((events) => [...new Set(events)])

/** The shape check cannot see where a hostname resolves; a name pointing at 10.0.0.1 passes it. */
export const assertPublicWebhookUrl = async (url: string) => {
  try {
    await assertPublicHttpsUrl(url)
  } catch {
    throw createError({
      statusCode: 400,
      message: 'Webhook URL must resolve to a public address',
      data: { code: 'WEBHOOK_URL_PRIVATE' },
    })
  }
}
