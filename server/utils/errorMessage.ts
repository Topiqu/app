import type { H3Error, H3Event } from 'h3'

import * as z from 'zod'
import { STATUS_CODES } from 'node:http'

type Translate = Awaited<ReturnType<typeof getServerTranslator>>
type Issue = z.core.$ZodIssue

// What a status says when the route threw it without a sentence of its own.
const STATUS_KEYS: Record<number, string> = {
  400: 'common.errorCodes.INVALID_REQUEST',
  401: 'common.errors.signInAgain',
  403: 'common.errors.noPermission',
  404: 'common.errorCodes.NOT_FOUND',
  409: 'common.errTypes.conflict',
  410: 'common.errors.gone',
  413: 'common.errors.tooLarge',
  415: 'common.errors.unsupportedFile',
  422: 'common.errTypes.unprocessableEntity',
  429: 'common.errors.tooManyRequests',
  500: 'common.errTypes.internalError',
  502: 'common.errors.upstream',
  503: 'common.errTypes.serviceUnavailable',
  504: 'common.errTypes.gatewayTimeout',
}

const englishDefault = z.locales.en().localeError

const issueKey = (issue: Issue): [key: string, params?: Record<string, unknown>] => {
  if (issue.code === 'invalid_type') return [issue.message.endsWith('received undefined') ? 'required' : 'invalid']
  if (issue.code === 'too_big')
    return [issue.origin === 'string' ? 'tooLong' : 'tooBig', { max: String(issue.maximum) }]
  if (issue.code === 'too_small') {
    if (issue.origin !== 'string') return ['tooSmall', { min: String(issue.minimum) }]
    return Number(issue.minimum) <= 1 ? ['required'] : ['tooShort', { min: String(issue.minimum) }]
  }
  return [issue.code === 'invalid_format' ? 'format' : 'invalid']
}

export const validationMessage = (issue: Issue, t: Translate) => {
  // A message the schema's author wrote says more than a generic one built from the issue code.
  const authored =
    issue.code === 'custom' ||
    (issue.code === 'invalid_type'
      ? !issue.message.startsWith('Invalid input: expected')
      : issue.message !== englishDefault(issue as Parameters<typeof englishDefault>[0]))
  if (authored && issue.message) return issue.message
  if (issue.code === 'unrecognized_keys')
    return t('common.errors.validation.unknownField', { field: issue.keys.join(', ') })
  const path = issue.path.join('.')
  if (!path) return t('common.errTypes.badRequest')
  // The form's own word for the field where there is one; the property path otherwise.
  const field = t(`common.errors.fields.${String(issue.path.at(-1))}`, undefined, true) ?? path
  const [key, params] = issueKey(issue)
  return t(`common.errors.validation.${key}`, { field, ...params })
}

/**
 * Rewrites what an API error tells the reader, in their interface language. A sentence the route translated
 * itself stays; otherwise a known `data.code`, a failed schema or the status decides. The thrown English
 * message stays in the code for logs and tests. The public API keeps its own wording.
 */
export const localizeError = async (error: H3Error, event: H3Event) => {
  if (error.unhandled || !event.path.startsWith('/api/') || event.path.startsWith('/api/v1/')) return
  const { translate: t } = await useServerI18n(event)
  if (error.message && event.context.translated?.has(error.message)) return
  const data = error.data as { code?: unknown; scope?: unknown; issues?: unknown } | undefined

  if (typeof data?.code === 'string' && /^\w{1,100}$/.test(data.code)) {
    const params: Record<string, unknown> = { ...data }
    if (typeof data.scope === 'string') params.permission = t(`common.members.scopes.${data.scope}`, undefined, true)
    const message = t(`common.errorCodes.${data.code}`, params, true)
    if (message) return void (error.message = message)
  }
  if (error.statusCode === 400 && Array.isArray(data?.issues) && data.issues.length) {
    const message = validationMessage(data.issues[0] as Issue, t)
    if (message) error.message = message
    return
  }
  const key = STATUS_KEYS[error.statusCode]
  if (!key) return
  // A 5xx sentence nobody translated is written for the operator (a missing key, an upstream reply), not the reader.
  const unsaid = !error.message || error.message.toLowerCase() === STATUS_CODES[error.statusCode]?.toLowerCase()
  if (unsaid || error.statusCode >= 500) error.message = t(key) ?? error.message
}

export const validationError = (error: unknown) =>
  createError({ statusCode: 400, statusMessage: 'Validation Error', message: (error as Error).message, data: error })

/** A body parsed outside `readValidatedBody` fails the way one parsed inside it does: 400, not an unhandled 500. */
export const parseBody = <T>(schema: { parse: (value: unknown) => T }, value: unknown): T => {
  try {
    return schema.parse(value)
  } catch (error) {
    if (!Array.isArray((error as { issues?: unknown } | null)?.issues)) throw error
    throw validationError(error)
  }
}
