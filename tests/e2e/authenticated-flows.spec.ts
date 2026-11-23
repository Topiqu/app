import { join } from 'node:path'
import { expect, test } from '@playwright/test'

import {
  applyProjectColorScheme,
  expectAccessible,
  expectNoHorizontalOverflow,
  expectOverlayWithinViewport,
  preparePage,
} from './helpers'

const authDir = join(process.cwd(), 'tests/e2e/.auth')
const localeFor = (projectName: string) => (projectName.endsWith('-cs') ? 'cs' : 'en')

test.describe('reader', () => {
  test.use({ storageState: join(authDir, 'reader.json') })

  test('profile', async ({ page }, testInfo) => {
    await preparePage(page)
    const locale = localeFor(testInfo.project.name)
    await page.goto(`/${locale}/${locale === 'cs' ? 'uzivatel' : 'user'}`)
    await expect(page.getByRole('heading').first()).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await expectAccessible(page)
  })

  test('profile save actions only appear after an edit', async ({ page }, testInfo) => {
    await preparePage(page)
    const locale = localeFor(testInfo.project.name)
    await page.goto(`/${locale}/${locale === 'cs' ? 'uzivatel' : 'user'}`)
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    const save = page.getByRole('button', { name: /Save changes|Uložit změny/i })
    await expect(save).toHaveCount(0)
    const username = page.getByRole('textbox', { name: /Username|Uživatelské jméno/i }).first()
    await username.fill(`${await username.inputValue()} edited`)
    await expect(save).toBeVisible()
    await expect(page.getByText(/Unsaved changes|Neuložené změny/i)).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })

  test('profile metrics share one geometry and the page reaches its end', async ({ page }, testInfo) => {
    await preparePage(page)
    const locale = localeFor(testInfo.project.name)
    await page.goto(`/${locale}/${locale === 'cs' ? 'uzivatel' : 'user'}`)
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    const metrics = page.locator('[data-profile-metric]')
    await expect(metrics).toHaveCount(5)
    const heights = await metrics.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height))
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1)

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect
      .poll(() => page.evaluate(() => window.scrollY + window.innerHeight))
      .toBeGreaterThanOrEqual(await page.evaluate(() => document.documentElement.scrollHeight - 1))
  })
})

test.describe('admin', () => {
  test.use({ storageState: join(authDir, 'admin.json') })

  for (const route of ['/admin', '/settings', '/admin/editor/new']) {
    test(route, async ({ page }, testInfo) => {
      await preparePage(page)
      await page.goto(`/${localeFor(testInfo.project.name)}${route}`)
      await expect(page.locator('main')).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await expectAccessible(page)
    })
  }

  test('phone editor leaves room to write and its toolbar controls do not collide', async ({ page }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) >= 640, 'Phone layout')
    await preparePage(page)
    await page.goto(`/${localeFor(testInfo.project.name)}/admin/editor/new`)
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    const commandBar = page.locator('[data-editor-command-bar]')
    const toolbar = page.locator('[data-editor-toolbar]')
    await expect(toolbar).toBeVisible({ timeout: 30_000 })
    expect((await commandBar.boundingBox())!.height).toBeLessThanOrEqual(72)
    expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(64)

    await toolbar.getByRole('button', { name: /^(More|Další)$/ }).click()
    const boxes = await toolbar.locator('button:visible, [role="status"]:visible').evaluateAll((nodes) =>
      nodes.map((node) => {
        const { left, right, top, bottom } = node.getBoundingClientRect()
        return { label: node.getAttribute('aria-label') ?? node.textContent?.trim(), left, right, top, bottom }
      }),
    )
    for (const [index, a] of boxes.entries())
      for (const b of boxes.slice(index + 1)) {
        const overlaps = a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
        expect(overlaps, `${a.label} overlaps ${b.label}`).toBe(false)
      }
    await toolbar.getByRole('button', { name: /^(More|Další)$/ }).click()

    const canvas = page.locator('.tiptap.ProseMirror')
    await canvas.click()
    await expect(page.locator('[data-client-dock]')).toBeHidden()
    // An empty article is too short to scroll, so the toolbar would never reach its sticky position.
    for (let line = 0; line < 40; line++) await page.keyboard.press('Enter')
    await canvas.evaluate((node) => node.scrollIntoView({ block: 'start' }))
    await expect
      .poll(async () => (await toolbar.boundingBox())!.y, 'the toolbar sticks below the app header')
      .toBeLessThanOrEqual(80)
    const { y, height } = (await toolbar.boundingBox())!
    expect(page.viewportSize()!.height - (y + height)).toBeGreaterThanOrEqual(page.viewportSize()!.height * 0.5)
    await expectNoHorizontalOverflow(page)
  })

  test('settings preserve tab state and only show save feedback when dirty', async ({ page }, testInfo) => {
    await preparePage(page)
    await page.goto(`/${localeFor(testInfo.project.name)}/settings?tab=branding`)
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()
    await expect(page.locator('main')).toBeVisible()
    await expect(page).toHaveURL(/tab=branding/)
    await expect(page.getByText(/unsaved|neuložen/i)).toHaveCount(0)
    const description = page.getByLabel(/Description|Popis/i).first()
    await description.fill(`${await description.inputValue()} updated`)
    await expect(page.getByText(/unsaved|neuložen/i)).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })

  test('statistics page and tags dialog remain accessible', async ({ page }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, 'Desktop sidebar interaction')
    await preparePage(page)
    await page.goto(`/${localeFor(testInfo.project.name)}/admin`)
    await expect(page.locator('main')).toBeVisible()
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    await page.getByRole('link', { name: /^(Statistics|Statistiky)$/ }).click()
    await expect(page).toHaveURL(/\/admin\/stats(?:[?#]|$)/)
    await expect(page.getByRole('heading', { name: /Statistics|Statistiky/ })).toBeVisible()
    await applyProjectColorScheme(page)
    await expectNoHorizontalOverflow(page)
    await expectAccessible(page)

    await page.goto(`/${localeFor(testInfo.project.name)}/admin`)
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    await page
      .locator('button')
      .filter({ hasText: /Manage Tags|Spravovat štítky/ })
      .first()
      .click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectOverlayWithinViewport(page)
    await expectAccessible(page)
  })

  test('draft workflow and header popovers remain readable', async ({ page }, testInfo) => {
    await preparePage(page)
    await page.goto(`/${localeFor(testInfo.project.name)}/drafts`)
    await expect(page.locator('main')).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await expectAccessible(page)

    const account = page.getByRole('button', { name: /^admin$/i }).first()
    await account.click()
    await expect(page.getByText(/admin@test\.local/i).filter({ visible: true })).toBeVisible()
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await expect(account).toBeFocused()

    const notifications = page.getByRole('button', { name: /Open notifications|Otevřít oznámení/i })
    await notifications.click()
    await expect(page.getByText(/No new notifications|Žádné nové notifikace/i)).toBeVisible()
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await expect(notifications).toBeFocused()
  })

  test('public article keeps the publication shell and shared reading state', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, 'Desktop article geometry')
    await preparePage(page)
    const localhostCookies = (await page.context().cookies()).map((cookie) => ({
      ...cookie,
      domain: 'localhost',
      expires: cookie.expires,
    }))
    await page.context().addCookies(localhostCookies)
    await page.goto('http://localhost:4173/cs/clanky/jak-postavit-udrzitelnou-redakci')
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    // Owners retain administration on their own publication; the foreign-host scenario is separate.
    await expect(page.getByRole('button', { name: 'Sbalit postranní panel', exact: true })).toBeVisible()
    const tocLinks = page.locator('aside nav a')
    expect(await tocLinks.count()).toBeGreaterThan(1)
    const secondHeading = tocLinks.nth(1)
    await secondHeading.click()
    await expect(page.locator('aside nav a[aria-current="location"]')).toHaveCount(1)

    const progress = page.locator('[aria-label="Reading progress"] [role="progressbar"]')
    await expect
      .poll(async () => {
        await page
          .locator('.topiqu-dashboard-scroll')
          .evaluate((element) => element.scrollTo({ top: element.scrollHeight, behavior: 'instant' }))
        return Number(await progress.getAttribute('aria-valuenow'))
      })
      .toBeGreaterThanOrEqual(99)
    await expectNoHorizontalOverflow(page)
    await expectAccessible(page)
  })
})

test.describe('superadmin', () => {
  test.use({ storageState: join(authDir, 'super.json') })

  test('client management', async ({ page }, testInfo) => {
    await preparePage(page)
    await page.goto(`/${localeFor(testInfo.project.name)}/master`)
    await expect(page.locator('main')).toBeVisible()
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()
    await expect(page.getByRole('heading', { name: /Client sites|Klientské weby/ })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await expectAccessible(page)
  })

  test('client create and global users workflows use constrained overlays', async ({ page }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, 'Desktop sidebar interaction')
    await preparePage(page)
    await page.goto(`/${localeFor(testInfo.project.name)}/master`)
    await expect(page.locator('main')).toBeVisible()
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    await page
      .locator('button')
      .filter({ hasText: /Client Management|Správa klientů/ })
      .first()
      .click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectAccessible(page)
    await page.keyboard.press('Escape')

    await page
      .locator('button')
      .filter({ hasText: /User List|Seznam uživatelů/ })
      .first()
      .click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectAccessible(page)
  })

  test('client edit and destructive actions use accessible overlays', async ({ page }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, 'Desktop table interaction')
    await preparePage(page)
    await page.goto(`/${localeFor(testInfo.project.name)}/master`)
    await expect(page.locator('main')).toBeVisible()
    await page.locator('html[data-topiqu-hydrated="true"]').waitFor()

    await page
      .getByRole('button', { name: /Edit|Upravit/i })
      .first()
      .click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectAccessible(page)
    await page.keyboard.press('Escape')

    await page
      .getByRole('button', { name: /Delete\/Deactivate|Smazat\/Deaktivovat/i })
      .first()
      .click()
    const confirmation = page.getByRole('dialog')
    await expect(confirmation).toBeVisible()
    await expect(confirmation.getByRole('button', { name: /Permanently delete|Trvale smazat/i })).toBeVisible()
    await expectAccessible(page)
  })
})

test.describe('permissions', () => {
  test.use({ storageState: join(authDir, 'reader.json') })

  for (const route of ['/admin', '/drafts', '/settings', '/master']) {
    test(`reader cannot open ${route}`, async ({ page }, testInfo) => {
      await preparePage(page)
      await page.goto(`/${localeFor(testInfo.project.name)}${route}`)
      await page.locator('html[data-topiqu-hydrated="true"]').waitFor()
      await expect(page).not.toHaveURL(new RegExp(`${route.replace('/', '\\/')}(?:[/?]|$)`))
    })
  }
})
