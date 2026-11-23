import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

// Read from disk, not `import`: the i18n plugin compiles imported locale JSON into message
// functions, so every string assertion against it would pass vacuously.
const catalogMessages = (locale: string): Record<string, string> =>
  JSON.parse(source(`i18n/locales/${locale}/common.json`)).common.integrationsCatalog

describe('settings integrations catalog copy', () => {
  it('keeps the Ad Manager card findable by the title+description filter under either name', () => {
    for (const catalog of ['cs', 'en', 'de', 'fr'].map(catalogMessages)) {
      expect(catalog.gamDescription).toContain('Google Ad Manager')
      expect(catalog.gamDescription).toContain('GAM')
      expect(catalog.gamBenefitOne).toBeTruthy()
      expect(catalog.gamBenefitTwo).toBeTruthy()
      expect(catalog.gamStepOne).toContain('/article/sidebar')
      expect(catalog.gamStepTwo).toBeTruthy()
      expect(catalog.gamStepThree).toBeTruthy()
      expect(catalog.gamConsentNote).toBeTruthy()
    }
  })

  it('introduces Shopify with benefits and setup steps in every interface locale', () => {
    for (const catalog of ['cs', 'en', 'de', 'fr'].map(catalogMessages)) {
      expect(catalog.shopifyBenefitOne).toBeTruthy()
      expect(catalog.shopifyBenefitTwo).toBeTruthy()
      expect(catalog.shopifyStepOne).toContain('Shopify App Store')
      expect(catalog.shopifyStepTwo).toBeTruthy()
      expect(catalog.shopifyStepThree).toContain('Topiqu')
    }
  })
})
