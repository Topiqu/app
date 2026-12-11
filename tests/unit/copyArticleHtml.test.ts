// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCopyArticleHtml } from '../../app/composables/useCopyArticleHtml'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn() }))
mockNuxtImport('$fetch', () => mocks.fetch)
mockNuxtImport('useToast', () => () => ({ add: mocks.toast }))
mockNuxtImport('useI18n', () => () => ({ t: (key: string) => key }))

type Item = { data: Record<string, Promise<Blob>> }
const write = vi.fn<(items: Item[]) => Promise<void>>()
const read = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.fetch.mockResolvedValue({ html: '<h2>Nadpis</h2>' })
  // As a browser does: the write fails when the content it waits for does.
  write.mockImplementation(async ([item]) => void (await Promise.all(Object.values(item!.data))))
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(public data: Item['data']) {}
    },
  )
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('copying an article as HTML', () => {
  it('copies rich text and its source, then says what to do with it', async () => {
    const { copyHtml, copying } = useCopyArticleHtml()
    await copyHtml('article-1', 'cs')

    expect(mocks.fetch).toHaveBeenCalledWith('/api/articles/article-1/html', { query: { language: 'cs' } })
    const { data } = write.mock.calls[0]![0][0]!
    for (const type of ['text/html', 'text/plain']) {
      const blob = await data[type]!
      expect(blob.type).toBe(type)
      await expect(read(blob)).resolves.toBe('<h2>Nadpis</h2>')
    }
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ color: 'success', title: 'articles.export.html.copied' })
    expect(copying.value).toBe(false)
  })

  it('starts the write inside the click, before the article arrives', () => {
    mocks.fetch.mockReturnValue(new Promise(() => {}))
    const { copyHtml, copying } = useCopyArticleHtml()
    void copyHtml('article-1')
    expect(write).toHaveBeenCalledOnce()
    expect(copying.value).toBe(true)
  })

  it('reports an article that did not load', async () => {
    mocks.fetch.mockRejectedValue(new Error('403'))
    const { copyHtml, copying } = useCopyArticleHtml()
    await copyHtml('article-1')
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ color: 'error', title: 'articles.export.html.failed' })
    expect(copying.value).toBe(false)
  })

  it('reports a browser without the clipboard', async () => {
    Reflect.deleteProperty(navigator, 'clipboard')
    await useCopyArticleHtml().copyHtml('article-1')
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ color: 'error', title: 'articles.export.html.failed' })
  })
})
