import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

import { expectNoHorizontalOverflow, expectOverlayWithinViewport, preparePage, waitForPageReady } from './helpers'

test.use({ storageState: join(process.cwd(), 'tests/e2e/.auth/admin.json') })

// Settings open on the Blog tab; the domain has its own.
const openDomainTab = (page: Page) =>
  page.getByRole('navigation', { name: 'Blog settings', exact: true }).getByText('Domain', { exact: true }).click()

test('domain setup exposes provider records and clears private certificate material', async ({ page }) => {
  await preparePage(page, { allowCancelledRequests: true })
  // Billing providers are outside this domain UI scenario and have no local credentials.
  await page.route('**/api/stripe/plans', (route) =>
    route.fulfill({ json: { PRO: { month: null, year: null }, PREMIUM: { month: null, year: null } } }),
  )
  await page.setViewportSize({ width: 320, height: 800 })
  const host = 'publication.example.com'
  await page.route('**/api/domain', (route) =>
    route.fulfill({
      json: {
        domain: 'fixture.topiqu.com',
        canUseCustomDomain: true,
        canConnectCustomDomain: true,
        currentVerification: null,
        pending: {
          domain: host,
          txt: { name: `_topiqu-verification.${host}`, value: 'topiqu-verification=synthetic-challenge' },
          routing: { type: 'CNAME', name: host, value: 'domains.topiqu.com' },
        },
        connections: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            host,
            state: 'CERTIFICATE',
            errorCode: null,
            cleanupRequestedAt: null,
            certificateExpiresAt: null,
            validationRecords: [
              {
                type: 'TXT',
                name: `_acme-challenge.${host}`,
                value: 'synthetic-cloudflare-validation-value'.repeat(3),
              },
            ],
          },
        ],
      },
    }),
  )
  await page.route('**/api/domain/certificate', (route) =>
    route.fulfill({ json: { ready: false, state: 'CERTIFICATE' } }),
  )
  await page.goto('/en/admin')
  await page.locator('html[data-topiqu-hydrated="true"]').waitFor()
  // Enter settings through client navigation so the lazy domain query is intercepted in the browser.
  const settings = page.getByRole('link', { name: 'Settings', exact: true }).first()
  if (!(await settings.isVisible())) {
    await page
      .getByRole('button', { name: /Open navigation|Open menu|Toggle sidebar/i })
      .first()
      .click()
  }
  await settings.click()
  await openDomainTab(page)
  const connection = page.getByRole('region', { name: host, exact: true })
  await expect(connection).toBeVisible()
  await expect(connection.getByText('Preparing HTTPS', { exact: true })).toBeVisible()
  await expect(connection.getByText('Permanent DNS records', { exact: true })).toBeVisible()
  await expect(connection.getByText('Additional Cloudflare verification', { exact: true })).toBeVisible()
  await expect(connection.getByText('topiqu-verification=synthetic-challenge', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Verify and switch', exact: true })).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  await connection.getByRole('button', { name: 'Own origin certificate', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Own origin certificate', exact: true })
  await expect(dialog).toBeVisible()
  await expectOverlayWithinViewport(page)
  await dialog.getByLabel('Certificate chain (PEM)', { exact: true }).fill('synthetic-public-fixture')
  await dialog.getByLabel('Private key (PEM)', { exact: true }).fill('synthetic-private-fixture')
  await dialog.getByRole('button', { name: 'Install certificate', exact: true }).click()
  await expect(dialog).toBeHidden()
  await connection.getByRole('button', { name: 'Own origin certificate', exact: true }).click()
  await expect(dialog.getByLabel('Private key (PEM)', { exact: true })).toHaveValue('')
  await expect(dialog.getByLabel('Certificate chain (PEM)', { exact: true })).toHaveValue('')
  await page.keyboard.press('Escape')
  await waitForPageReady(page)
})

test('a legacy disconnect can be completed without stale adoption errors', async ({ page }) => {
  await preparePage(page, { allowCancelledRequests: true })
  await page.setViewportSize({ width: 320, height: 800 })
  let complete = false
  const id = '00000000-0000-4000-8000-000000000001'
  await page.route('**/api/stripe/plans', (route) =>
    route.fulfill({ json: { PRO: { month: null, year: null }, PREMIUM: { month: null, year: null } } }),
  )
  await page.route('**/api/domain', (route) =>
    route.fulfill({
      json: {
        domain: 'fixture.topiqu.com',
        canUseCustomDomain: true,
        canConnectCustomDomain: true,
        currentVerification: null,
        pending: null,
        connections: complete
          ? []
          : [
              {
                id,
                host: 'old.example.com',
                state: 'DISCONNECTING',
                cleanupRequestedAt: '2026-01-01T00:00:00.000Z',
                certificateExpiresAt: null,
                validationRecords: [],
                errorCode: 'ADOPTION_REQUIRED',
              },
            ],
      },
    }),
  )
  await page.route('**/api/domain/refresh', (route) => {
    complete = true
    return route.fulfill({ json: { ready: false, state: 'DISCONNECTED' } })
  })
  await page.goto('/en/admin')
  await page.locator('html[data-topiqu-hydrated="true"]').waitFor()
  const settings = page.getByRole('link', { name: 'Settings', exact: true }).first()
  if (!(await settings.isVisible()))
    await page
      .getByRole('button', { name: /Open navigation|Open menu|Toggle sidebar/i })
      .first()
      .click()
  await settings.click()
  await openDomainTab(page)
  const connection = page.getByRole('region', { name: 'old.example.com', exact: true })
  await expect(connection).toBeVisible()
  await expect(
    connection.getByText('Existing provider configuration needs review by a platform administrator.', { exact: true }),
  ).toHaveCount(0)
  const retry = connection.getByRole('button', { name: 'Complete disconnection', exact: true })
  await expect(retry).toBeEnabled()
  const request = page.waitForRequest((r) => r.url().endsWith('/api/domain/refresh') && r.method() === 'POST')
  await retry.click()
  expect((await request).postDataJSON()).toEqual({ connectionId: id })
  await expect(connection).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
})

test('domain progress preserves DNS history and separates activation from address changes', async ({ page }) => {
  await preparePage(page, { allowCancelledRequests: true })
  await page.setViewportSize({ width: 320, height: 800 })
  const host = 'progress.example.test'
  let checked = false
  let active = false
  const dns = {
    domain: host,
    txt: { name: `_topiqu-verification.${host}`, value: 'topiqu-verification=fixture-keep' },
    routing: { type: 'CNAME', name: host, value: 'domains.topiqu.com' },
  }
  await page.route('**/api/stripe/plans', (route) =>
    route.fulfill({ json: { PRO: { month: null, year: null }, PREMIUM: { month: null, year: null } } }),
  )
  await page.route('**/api/domain', (route) =>
    route.fulfill({
      json: {
        domain: active ? host : 'fixture.topiqu.com',
        canUseCustomDomain: true,
        canConnectCustomDomain: true,
        pending: active ? null : dns,
        currentVerification: active ? dns : null,
        connections: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            host,
            dns,
            state: checked ? 'READY' : 'CERTIFICATE',
            errorCode: null,
            cleanupRequestedAt: null,
            certificateExpiresAt: null,
            checkedAt: '2026-01-01T10:00:00.000Z',
            validationRecords: [
              {
                type: 'TXT',
                name: `_acme-challenge.${host}`,
                value: 'new-challenge',
                active: true,
                purpose: 'certificate',
              },
              {
                type: 'TXT',
                name: `_acme-challenge.${host}`,
                value: 'previous-challenge',
                active: false,
                purpose: 'certificate',
              },
            ],
          },
        ],
      },
    }),
  )
  await page.route('**/api/domain/refresh', (route) => {
    checked = true
    return route.fulfill({ json: { ready: true, state: 'READY' } })
  })
  await page.route('**/api/domain/pending/verify', (route) => {
    active = true
    return route.fulfill({ json: { verified: true, domain: host } })
  })
  await page.goto('/en/admin')
  await page.locator('html[data-topiqu-hydrated="true"]').waitFor()
  const settings = page.getByRole('link', { name: 'Settings', exact: true }).first()
  if (!(await settings.isVisible()))
    await page
      .getByRole('button', { name: /Open navigation|Open menu|Toggle sidebar/i })
      .first()
      .click()
  await settings.click()
  await openDomainTab(page)
  const connection = page.getByRole('region', { name: host, exact: true })
  await expect(connection.getByRole('list', { name: 'Connection progress' })).toBeVisible()
  await expect(connection.getByText('new-challenge', { exact: true })).toBeVisible()
  await connection.locator('summary').filter({ hasText: 'Previous Cloudflare records' }).click()
  await expect(connection.getByText('previous-challenge', { exact: true })).toBeVisible()
  await expect(connection.getByText('topiqu-verification=fixture-keep', { exact: true })).toBeVisible()
  await connection.getByRole('button', { name: 'Check connection', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Verify and switch', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Verify and switch', exact: true }).click()
  await expect(page.getByRole('link', { name: host, exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'New custom domain', exact: true })).toHaveCount(0)
  await connection.locator('summary').filter({ hasText: 'DNS instructions and previous records' }).click()
  await expect(connection.getByText('topiqu-verification=fixture-keep', { exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: test.info().outputPath('domain-ready-320.png'), fullPage: true })
  await page.getByRole('button', { name: 'Change blog address', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'New custom domain', exact: true })).toBeVisible()
})
