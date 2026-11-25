import type { H3Event } from 'h3'

import * as z from 'zod'
import { createError } from 'h3'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { uiLanguageOf } from '../../shared/utils/language'

const LOCALES = ['en', 'cs', 'de', 'fr'] as const
const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `i18n/locales/${locale}/common.json`), 'utf8')) as {
    common: {
      errorCodes: Record<string, string>
      errors: { validation: Record<string, string>; fields: Record<string, string> }
    }
  }

const event = (path = '/api/articles/1') => ({ path, context: {} }) as H3Event
const invalid = (schema: z.ZodType, value: unknown) =>
  createError({ statusCode: 400, statusMessage: 'Validation Error', data: schema.safeParse(value).error })

const setup = async (locale = 'cs') => {
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('uiLanguageOf', uiLanguageOf)
  const { useServerI18n } = await import('../../server/utils/i18n')
  vi.stubGlobal('useServerI18n', (request: H3Event) => useServerI18n(request, { locale, messages: messages(locale) }))
  return import('../../server/utils/errorMessage')
}

describe('localizeError', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const localized = async (input: Parameters<typeof createError>[0], path?: string, locale?: string) => {
    const { localizeError } = await setup(locale)
    const error = createError(input)
    await localizeError(error, event(path))
    return error.message
  }

  it('names the missing permission the way the members page does', async () => {
    const { localizeError } = await setup()
    vi.stubGlobal('TENANT_SCOPES', [])
    const { missingScope } = await import('../../server/utils/tenantMembership')
    const error = missingScope('ARTICLE_PUBLISH')
    expect(error.message).toBe('Missing tenant scope: ARTICLE_PUBLISH')
    await localizeError(error, event())
    expect(error.message).toBe(
      'K tomuto potřebujete oprávnění „Publikovat a stahovat články“. Požádejte o něj vlastníka blogu.',
    )
    expect(error.statusCode).toBe(403)
  })

  it('fills the placeholders of a code from its data', async () => {
    const message = await localized(
      { statusCode: 409, message: 'At most 10 API keys per site', data: { code: 'API_KEY_LIMIT', max: 10 } },
      undefined,
      'en',
    )
    expect(message).toBe('A blog can have at most 10 API keys. Delete one you no longer use.')
  })

  it('keeps the route message for a code without a translation and does not warn', async () => {
    expect(await localized({ statusCode: 409, message: 'Už existuje', data: { code: 'KNOWLEDGE_DUPLICATE' } })).toBe(
      'Už existuje',
    )
    expect(warn).not.toHaveBeenCalled()
  })

  it('leaves a sentence the route translated itself, whatever its code or status', async () => {
    const { localizeError } = await setup()
    const request = event()
    const { translate } = await useServerI18n(request)
    const said = translate('common.errors.commentsDisabled')!
    for (const input of [
      { statusCode: 403, message: said, data: { code: 'PAID_PLAN_REQUIRED' } },
      { statusCode: 503, message: said },
    ]) {
      const error = createError(input)
      await localizeError(error, request)
      expect(error.message).toBe(said)
    }
  })

  it('turns a failed schema into one sentence about the first field', async () => {
    const { localizeError } = await setup()
    const schema = z.strictObject({ title: z.string().max(5), slug: z.string().min(1), count: z.number().min(3) })
    const cases: [unknown, string][] = [
      [{ title: 'příliš dlouhý', slug: 'a', count: 3 }, 'Pole „Titulek“ může mít nejvýše 5 znaků.'],
      [{ title: 'ok', count: 3 }, 'Pole „Adresa URL“ je povinné.'],
      [{ title: 'ok', slug: '', count: 3 }, 'Pole „Adresa URL“ je povinné.'],
      [{ title: 'ok', slug: 'a', count: 1 }, 'Pole „count“ musí být alespoň 3.'],
      [{ title: 'ok', slug: 'a', count: 'x' }, 'Pole „count“ má neplatnou hodnotu.'],
      [{ title: 'ok', slug: 'a', count: 3, userId: 'u' }, 'Požadavek obsahuje pole, které nelze nastavit: userId.'],
    ]
    for (const [value, message] of cases) {
      const error = invalid(schema, value)
      await localizeError(error, event())
      expect(error.message).toBe(message)
    }
    expect(warn).not.toHaveBeenCalled()
  })

  it("keeps a message the schema's author wrote", async () => {
    const { localizeError } = await setup()
    const error = invalid(z.object({ slug: z.string().regex(/^[a-z]+$/, 'Jen malá písmena') }), { slug: 'A1' })
    await localizeError(error, event())
    expect(error.message).toBe('Jen malá písmena')
  })

  it('explains a status thrown without a sentence of its own', async () => {
    expect(await localized({ statusCode: 403 })).toBe('K tomuto nemáte oprávnění.')
    expect(await localized({ statusCode: 401, statusMessage: 'Unauthorized' })).toBe(
      'Vaše přihlášení vypršelo. Přihlaste se znovu.',
    )
    expect(await localized({ statusCode: 429 })).toMatch(/^Příliš mnoho požadavků/)
    expect(await localized({ statusCode: 404 })).toBe('Tato položka už neexistuje. Obnovte stránku.')
    expect(await localized({ statusCode: 404, statusMessage: 'Not found' })).toBe(
      'Tato položka už neexistuje. Obnovte stránku.',
    )
    expect(await localized({ statusCode: 400 })).toBe('Požadavek není platný. Obnovte stránku a zkuste to znovu.')
    expect(await localized({ statusCode: 418 })).toBe('')
  })

  it('keeps an untranslated 4xx sentence but never an operator-facing 5xx one', async () => {
    expect(await localized({ statusCode: 409, message: 'Adjustment exceeds available article credits' })).toBe(
      'Adjustment exceeds available article credits',
    )
    expect(await localized({ statusCode: 500, message: 'Missing STRIPE_SK env' })).not.toContain('STRIPE')
    expect(await localized({ statusCode: 502, message: 'GAM token endpoint returned no access_token' })).toBe(
      'Napojená služba neodpověděla. Zkuste to za chvíli znovu.',
    )
  })

  it('touches neither an unhandled error, a page request nor the public API', async () => {
    const { localizeError } = await setup()
    // h3 marks what a route did not throw itself; Nitro then answers "Server Error" on its own.
    const unhandled = Object.assign(createError(new Error('boom')), { unhandled: true })
    await localizeError(unhandled, event())
    expect(unhandled.message).toBe('boom')
    expect(await localized({ statusCode: 403 }, '/admin')).toBe('')
    expect(await localized({ statusCode: 403, message: 'API key lacks the PUBLISH scope' }, '/api/v1/articles')).toBe(
      'API key lacks the PUBLISH scope',
    )
    expect(await localized({ statusCode: 404 }, '/api/v1/articles/1')).toBe('')
  })

  it('makes a body parsed by hand fail as a 400 with its issues', async () => {
    const { parseBody, localizeError } = await setup()
    const schema = z.object({ enabled: z.boolean() })
    expect(parseBody(schema, { enabled: true })).toEqual({ enabled: true })
    const error = (() => {
      try {
        parseBody(schema, {})
      } catch (thrown) {
        return thrown as ReturnType<typeof createError>
      }
    })()!
    expect(error.statusCode).toBe(400)
    expect(error.message).toMatch(/invalid_type/)
    await localizeError(error, event())
    expect(error.message).toBe('Pole „enabled“ je povinné.')
    expect(() => parseBody({ parse: () => JSON.parse('{') }, null)).toThrow(SyntaxError)
  })

  it('has every code, validation text and field name in all four interface languages', () => {
    const [en, ...rest] = LOCALES.map(messages)
    for (const other of rest) {
      expect(Object.keys(other.common.errorCodes).sort()).toEqual(Object.keys(en!.common.errorCodes).sort())
      expect(Object.keys(other.common.errors.validation).sort()).toEqual(
        Object.keys(en!.common.errors.validation).sort(),
      )
      expect(Object.keys(other.common.errors.fields).sort()).toEqual(Object.keys(en!.common.errors.fields).sort())
    }
  })

  it('has a sentence for every code a route throws through the shared helpers', () => {
    const codes = messages('en').common.errorCodes
    for (const code of ['MISSING_SCOPE', 'NOT_A_MEMBER', 'NO_TENANT', 'AI_PLAN_REQUIRED', 'PAID_PLAN_REQUIRED'])
      expect(codes[code]).toBeTruthy()
    expect(codes.NOT_FOUND).toBe('This item no longer exists. Reload the page.')
  })
})
