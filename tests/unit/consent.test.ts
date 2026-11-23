import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'

import {
  CONSENT_VERSION,
  consentLauncherFor,
  consentCapabilities,
  consentCovers,
  createConsentDecision,
  hasAnalyticsConsent,
  hasMarketingConsent,
} from '../../shared/utils/consent'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const appFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? appFiles(path) : /\.(ts|vue)$/.test(entry.name) ? [path] : []
  })

describe('tenant consent capabilities', () => {
  it('offers first-party view statistics on every tenant publication', () => {
    expect(consentCapabilities({ plan: 'BASIC' })).toMatchObject({
      analytics: true,
      googleAnalytics: false,
      marketing: false,
    })
  })

  it('only exposes Google Analytics when the tenant configuration can really load it', () => {
    expect(consentCapabilities({ plan: 'PRO', allowGtag: true, gtagId: 'G-TENANT123' }).googleAnalytics).toBe(true)
    expect(consentCapabilities({ plan: 'BASIC', allowGtag: true, gtagId: 'G-TENANT123' }).googleAnalytics).toBe(false)
    expect(consentCapabilities({ plan: 'PRO', allowGtag: false, gtagId: 'G-TENANT123' }).googleAnalytics).toBe(false)
    expect(consentCapabilities({ plan: 'PRO', allowGtag: true, gtagId: 'not-a-ga-id' }).googleAnalytics).toBe(false)
  })

  it('offers marketing only where tenant GAM can load', () => {
    expect(consentCapabilities({ plan: 'BASIC' }).marketing).toBe(false)
    expect(consentCapabilities({ plan: 'BASIC', gamNetworkCode: '123456' }).marketing).toBe(false)
    expect(consentCapabilities({ plan: 'PRO' }).marketing).toBe(false)
    expect(consentCapabilities({ plan: 'PRO', gamNetworkCode: '123456' }).marketing).toBe(true)
  })

  it('keeps the halted-era snapshot for sites without GAM, so stored choices stay valid', () => {
    expect(consentCapabilities({ id: 'site-1', plan: 'PRO' }).configuration).toBe('["site-1",null,null]')
    expect(consentCapabilities({ id: 'site-1', plan: 'PRO', gamNetworkCode: ' 123 ' }).configuration).toBe(
      '["site-1",null,"gam:123"]',
    )
  })
})

describe('stored consent', () => {
  const analyticsOnly = { analytics: true, googleAnalytics: false, marketing: false }

  it('normalizes unavailable choices and records the configuration shown to the visitor', () => {
    const decision = createConsentDecision(
      analyticsOnly,
      { analytics: true, marketing: true },
      '2026-08-24T12:00:00.000Z',
    )

    expect(decision).toEqual({
      version: CONSENT_VERSION,
      analytics: true,
      marketing: false,
      configuration: '',
      services: { internalAnalytics: true, googleAnalytics: false, marketing: false },
      decidedAt: '2026-08-24T12:00:00.000Z',
    })
    expect(hasAnalyticsConsent(decision)).toBe(true)
    expect(hasMarketingConsent(decision)).toBe(false)
    expect(consentCovers(decision, analyticsOnly)).toBe(true)
  })

  it('asks again when the tenant later enables a new external service', () => {
    const decision = createConsentDecision(analyticsOnly, { analytics: false, marketing: false })

    expect(consentCovers(decision, { ...analyticsOnly, googleAnalytics: true })).toBe(false)
    expect(consentCovers(decision, { ...analyticsOnly, marketing: true })).toBe(false)
  })

  it('rejects malformed or obsolete cookie payloads', () => {
    expect(consentCovers(null, analyticsOnly)).toBe(false)
    expect(consentCovers({ version: 0, analytics: true }, analyticsOnly)).toBe(false)
    expect(hasAnalyticsConsent('granted')).toBe(false)
  })

  it('does not extend a granted category to newly added services or another tenant', () => {
    const site = { id: 'site-1', plan: 'PRO' }
    const decision = createConsentDecision(consentCapabilities(site), { analytics: true, marketing: true })
    expect(hasAnalyticsConsent(decision, consentCapabilities({ ...site, allowGtag: true, gtagId: 'G-NEW123' }))).toBe(
      false,
    )
    expect(hasAnalyticsConsent(decision, consentCapabilities({ ...site, id: 'site-2' }))).toBe(false)
  })

  it('requires a new decision when Google Analytics or the GAM network changes', () => {
    const site = { id: 'site-1', plan: 'PRO', allowGtag: true, gtagId: 'G-ONE123', gamNetworkCode: '123' }
    const decision = createConsentDecision(consentCapabilities(site), { analytics: true, marketing: true })
    expect(hasMarketingConsent(decision, consentCapabilities(site))).toBe(true)
    expect(consentCovers(decision, consentCapabilities({ ...site, gtagId: 'G-TWO456' }))).toBe(false)
    expect(hasMarketingConsent(decision, consentCapabilities({ ...site, gamNetworkCode: '456' }))).toBe(false)
    expect(hasMarketingConsent(decision, consentCapabilities({ ...site, plan: 'BASIC' }))).toBe(false)
  })
})

describe('consent settings launcher', () => {
  it('puts settings inside ClientVersion for both privileged roles', () => {
    expect(consentLauncherFor('admin', true)).toBe('client-version')
    expect(consentLauncherFor('superadmin', false)).toBe('client-version')
  })

  it('treats a privileged role on another tenant host as a reader', () => {
    expect(consentLauncherFor('admin', true, true)).toBe('cookie-button')
    expect(consentLauncherFor('superadmin', false, true)).toBe('none')
  })

  it('uses the bottom-right cookie button only for readers on publication pages', () => {
    expect(consentLauncherFor('user', true)).toBe('cookie-button')
    expect(consentLauncherFor(undefined, true)).toBe('cookie-button')
    expect(consentLauncherFor('user', false)).toBe('none')
    expect(consentLauncherFor(undefined, false)).toBe('none')
  })
})

describe('consent integration contracts', () => {
  it('keeps external measurement manual', () => {
    const config = source('nuxt.config.ts')

    expect(config).toContain("initMode: 'manual'")
    expect(config).toContain("cookie_domain: 'none'")
    expect(appFiles('app').filter((path) => source(path).includes('useGtag('))).toEqual([
      join('app', 'composables', 'useGoogleAnalyticsConsent.ts'),
    ])
    const sentry = source('sentry.client.config.ts')
    expect(sentry).not.toContain('replayIntegration')
    expect(sentry).not.toContain('tracesSampleRate')
  })
})
