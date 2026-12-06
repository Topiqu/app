import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

const script = readFileSync('public/embed/cards.js', 'utf8')

const card = (id: string, price = '<p data-topiqu-price="">od 349 Kč</p>') =>
  `<div data-topiqu-product="${id}" data-topiqu-from="article-1" data-topiqu-host="blog.shop.test" data-topiqu-lang="cs">` +
  `<img src="https://cdn.test/old.webp" alt=""><p><strong data-topiqu-name="">Rýč</strong></p>${price}` +
  `<p><a href="https://shop.test/ryc?utm_source=topiqu&amp;utm_medium=article&amp;utm_campaign=jak-ryt">Zobrazit produkt →</a></p></div>`

const run = async (html: string, products: Record<string, unknown>) => {
  document.body.innerHTML = html
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ products }) }))
  vi.stubGlobal('fetch', fetchMock)
  delete (window as { topiquCards?: boolean }).topiquCards
  new Function(script)()
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve))
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('embedded product cards', () => {
  it("asks the card's own publication once and writes today's facts", async () => {
    const fetchMock = await run(card('p1') + card('p2', ''), {
      p1: { name: 'Rýč Pro', url: 'https://shop.test/ryc-pro', price: 'od 399 Kč', image: 'https://cdn.test/new.webp' },
      p2: { name: 'Hrábě', url: 'https://shop.test/hrabe', price: 'od 199 Kč', image: null },
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('https://blog.shop.test/embed/products?ids=p1%2Cp2&lang=cs')

    const [first, second] = [...document.querySelectorAll('[data-topiqu-product]')]
    expect(first!.querySelector('[data-topiqu-name]')!.textContent).toBe('Rýč Pro')
    expect(first!.querySelector('[data-topiqu-price]')!.textContent).toBe('od 399 Kč')
    expect(first!.querySelector('img')!.getAttribute('src')).toBe('https://cdn.test/new.webp')
    // The link moved; the campaign the export gave it stays.
    expect(first!.querySelector('a')!.href).toBe(
      'https://shop.test/ryc-pro?utm_source=topiqu&utm_medium=article&utm_campaign=jak-ryt',
    )
    expect(second!.querySelector('[data-topiqu-price]')!.textContent).toBe('od 199 Kč')
  })

  it('leaves a plain link once the shop no longer sells the product', async () => {
    await run(card('gone'), {})
    expect(document.querySelector('[data-topiqu-product]')).toBeNull()
    expect(document.body.innerHTML).toBe(
      '<p><a href="https://shop.test/ryc?utm_source=topiqu&amp;utm_medium=article&amp;utm_campaign=jak-ryt">Rýč</a></p>',
    )
  })

  it('asks in groups of 50, so a card beyond one answer is not taken for a product that is gone', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `p${index}`)
    const all = Object.fromEntries(
      ids.map((id) => [id, { name: id, url: `https://shop.test/${id}`, price: null, image: null }]),
    )
    const fetchMock = await run(ids.map((id) => card(id)).join(''), all)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve))
    expect(document.querySelectorAll('[data-topiqu-product]')).toHaveLength(51)
  })

  it('never follows a link that is not https', async () => {
    await run(card('p1'), { p1: { name: 'X', url: 'javascript:alert(1)', price: null, image: null } })
    expect(document.querySelector('a')!.href).toContain('https://shop.test/ryc')
    expect(document.querySelector('[data-topiqu-name]')!.textContent).toBe('Rýč')
  })

  it('reports a click to the publication that owns the card', async () => {
    await run(card('p1'), { p1: { name: 'Rýč', url: 'https://shop.test/ryc', price: null, image: null } })
    const beacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { sendBeacon: beacon })
    document.querySelector('a')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(beacon).toHaveBeenCalledWith(
      'https://blog.shop.test/embed/click',
      JSON.stringify({ article: 'article-1', product: 'p1' }),
    )
  })

  it('ships the same script in the WordPress plugin, which may not load remote code', () => {
    expect(readFileSync('wordpress/topiqu-sync/assets/topiqu-cards.js', 'utf8')).toBe(script)
  })
})
