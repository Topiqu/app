import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PortableArticle } from '../../server/utils/articleExport'

import { stubNitroImports } from '../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../server/utils/sanitize'), 'escapeHtml', 'sanitizeHtml')
  await stubNitroImports(import('../../server/utils/images/caption'), 'renderCredit')
}

await stubImports()
const { EXPORT_PROFILES, exportArticleHtml, exportArticleMarkdown, portableArticleHtml } =
  await import('../../server/utils/articleExport')

const origin = 'https://tenant.example'
const articleUrl = `${origin}/cs/clanky/clanek`

const article = (content: string, extra: Partial<PortableArticle> = {}): PortableArticle => ({
  id: 'article-1',
  slug: 'clanek',
  language: 'cs',
  content,
  imageCredit: null,
  answer: null,
  keyTakeaways: [],
  faq: null,
  sources: [],
  ...extra,
})

const wordpress = (content: string, extra: Partial<PortableArticle> = {}, discloseAi = true) =>
  portableArticleHtml(article(content, extra), { profile: EXPORT_PROFILES.wordpress, origin, discloseAi })
const shopify = (content: string, extra: Partial<PortableArticle> = {}, discloseAi = true) =>
  portableArticleHtml(article(content, extra), { profile: EXPORT_PROFILES.shopify, origin, discloseAi })

const attr = (value: unknown) => JSON.stringify(value).replace(/"/g, '&quot;')
const poll = `<div data-type="poll" data-poll-id="poll-1" data-question="Kam na dovolenou?" data-options="${attr([
  { id: 'o1', label: 'Hory' },
  { id: 'o2', label: 'Moře' },
])}"></div>`
const quiz = `<div data-type="quiz" data-quiz-id="quiz-1" data-title="Test znalostí" data-questions="${attr([
  {
    pollId: 'q1',
    question: 'Hlavní město?',
    options: [
      { id: 'a', label: 'Praha', correct: true },
      { id: 'b', label: 'Brno' },
    ],
    explanation: 'Praha je hlavní město.',
  },
])}"></div>`
const youtube =
  '<div data-youtube-video=""><iframe class="youtube-video" src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42" allowfullscreen></iframe></div>'

describe('portable article export', () => {
  it('turns a poll into its question and options with a link to vote on the blog', () => {
    for (const html of [wordpress(poll), shopify(poll)]) {
      expect(html).toContain('<strong>Kam na dovolenou?</strong>')
      expect(html).toContain('<li>Hory</li><li>Moře</li>')
      expect(html).toContain(`href="${articleUrl}"`)
      expect(html).toContain('Hlasovat v anketě na našem blogu')
      expect(html).not.toContain('data-')
    }
    expect(wordpress(poll)).toContain('class="topiqu-poll"')
    expect(wordpress('<div data-type="poll" data-question="Unsaved"></div>')).not.toContain('Unsaved')
  })

  it('shows quiz questions without giving the answers away', () => {
    const html = wordpress(quiz)
    expect(html).toContain('<strong>Test znalostí</strong>')
    expect(html).toContain('1. Hlavní město?')
    expect(html).toContain('<li>Praha</li><li>Brno</li>')
    expect(html).toContain('Vyzkoušet kvíz na našem blogu')
    expect(html).not.toMatch(/correct|Praha je hlavní město/)
    expect(wordpress('<div data-type="quiz" data-quiz-id="quiz-2" data-questions="[]"></div><p>Text</p>')).toBe(
      '<p>Text</p>',
    )
  })

  it('gives WordPress an embeddable video URL and Shopify a responsive privacy-enhanced player', () => {
    const wp = wordpress(`<figure class="article-video">${youtube}<figcaption>Video</figcaption></figure>`)
    expect(wp).toContain('<p>https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=42s</p>')
    expect(wp).toContain('<figure class="topiqu-video">')
    expect(wp).not.toContain('<iframe')

    const shop = shopify(youtube)
    expect(shop).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42"')
    expect(shop).toContain('padding-bottom:56.25%')
    expect(shop).toContain('allowfullscreen')
    expect(shopify('<iframe src="https://tracker.example/frame"></iframe><p>x</p>')).toBe('<p>x</p>')
  })

  it('makes CTA links absolute and drops a CTA without a usable link', () => {
    const cta = (url: string) =>
      `<div data-type="cta" data-tone="info" data-title="Kup teď" data-text="Sleva" data-label="Do obchodu" data-url="${url}"><p>fallback</p></div>`
    const wp = wordpress(cta('/cs/kontakt'))
    expect(wp).toContain(`<a href="${origin}/cs/kontakt" class="topiqu-cta__button wp-element-button">Do obchodu</a>`)
    expect(wp).toContain('class="topiqu-cta topiqu-cta--info"')
    expect(shopify(cta('/cs/kontakt'))).toMatch(
      /<a href="https:\/\/tenant\.example\/cs\/kontakt" style="[^"]*background:#2563eb/,
    )
    expect(wordpress(cta('javascript:alert(1)'))).toBe('')
  })

  it('renders a product card from its live facts', () => {
    const product =
      '<div data-type="product" data-product-id="p1" data-url="https://shop.example/item" data-name="Konvice" data-price="1299" data-currency="CZK" data-image="https://cdn.example/p.jpg"><p><a href="https://shop.example/item">Konvice</a></p></div>'
    const html = wordpress(product)
    expect(html).toContain('<strong data-topiqu-name="">Konvice</strong>')
    expect(html).toContain('od 1&nbsp;299,00&nbsp;Kč')
    expect(html).toContain('<a href="https://shop.example/item" rel="noopener">Zobrazit produkt →</a>')
    expect(html).toContain('src="https://cdn.example/p.jpg"')
    expect(
      wordpress('<div data-type="product" data-product-id="p1"><p><a href="https://shop.example">Odkaz</a></p></div>'),
    ).toBe('<p><a href="https://shop.example/">Odkaz</a></p>')
  })

  it('never passes on a marker an author typed: the script would ask the host it names', () => {
    const forged =
      '<div data-topiqu-product="x" data-topiqu-host="attacker.example"><p><strong data-topiqu-name="">Sleva</strong></p><p><a href="https://shop.example/">Odkaz</a></p></div>'
    const html = wordpress(forged)
    expect(html).not.toContain('data-topiqu')
    expect(html).toContain('<a href="https://shop.example/">Odkaz</a>')
  })

  it('marks a card for the embed script where the host keeps data attributes', () => {
    const product =
      '<div data-type="product" data-product-id="p1" data-url="https://shop.example/item" data-name="Konvice" data-price="1299" data-currency="CZK"><p><a href="https://shop.example/item">Konvice</a></p></div>'
    const markers =
      'data-topiqu-product="p1" data-topiqu-from="article-1" data-topiqu-host="tenant.example" data-topiqu-lang="cs"'
    const wp = wordpress(product)
    expect(wp).toContain(markers)
    expect(wp).toContain('<p data-topiqu-price="" class="topiqu-product__price">')
    // WordPress drops scripts from post content; the plugin enqueues its own copy.
    expect(wp).not.toContain('<script')

    // Shopify drops data attributes from an article body, so its copy stays as exported.
    expect(shopify(product)).not.toContain('data-topiqu')

    const plain = portableArticleHtml(article(product), { profile: EXPORT_PROFILES.plain, origin, discloseAi: true })
    expect(plain).not.toContain('data-topiqu')
    expect(plain).not.toContain('<script')
  })

  it('makes the callout label visible and styles blocks per host', () => {
    const callout = '<aside data-type="callout" data-tone="tip" aria-label="Tip"><p>Zalévejte ráno.</p></aside>'
    const wp = wordpress(callout)
    expect(wp).toContain(
      '<aside class="topiqu-callout topiqu-callout--tip"><p class="topiqu-callout__label"><strong>Tip</strong></p>',
    )
    expect(wp).not.toContain('aria-label')
    const shop = shopify(callout)
    expect(shop).toMatch(/<aside style="[^"]*border-left:3px solid #16a34a/)
    expect(shop).not.toContain('class=')

    const prosCons =
      '<div data-type="pros-cons"><p data-pros-cons-title="">Verdikt</p><div data-side="pros"><p>Výhody</p><ul><li><p>Levné</p></li></ul></div><div data-side="cons"><p>Nevýhody</p><ul><li><p>Hlučné</p></li></ul></div></div>'
    expect(wordpress(prosCons)).toContain('<p class="topiqu-proscons__title"><strong>Verdikt</strong></p>')
    expect(wordpress(prosCons)).toContain(
      '<div class="topiqu-proscons__side topiqu-proscons__side--cons"><p class="topiqu-proscons__label"><strong>Nevýhody</strong></p>',
    )
    expect(shopify(prosCons)).toContain('color:#dc2626')
  })

  it('keeps image alignment and wraps wide tables', () => {
    const figure =
      '<figure class="article-image" data-align="float-left" style="width: 40%"><img src="/img.jpg" alt="Kompost" data-article-lightbox="true"><figcaption>Foto</figcaption></figure>'
    expect(wordpress(figure)).toContain(
      '<figure class="topiqu-figure topiqu-figure--float-left alignleft" style="width: 40%">',
    )
    expect(wordpress(figure)).toContain(`src="${origin}/img.jpg"`)
    expect(shopify(figure)).toContain('style="width: 40%;float:left;max-width:50%')
    expect(shopify(figure)).toMatch(/<figcaption style="[^"]*text-align:left">Foto<\/figcaption>/)

    const table = '<table><tbody><tr><td style="background-color: #fee">A</td></tr></tbody></table>'
    expect(wordpress(table)).toBe(
      '<figure class="topiqu-table wp-block-table"><table><tbody><tr><td style="background-color: #fee">A</td></tr></tbody></table></figure>',
    )
    expect(shopify(table)).toMatch(/^<div style="overflow-x:auto[^"]*"><table style="width:100%/)
    expect(shopify(table)).toContain('style="background-color: #fee;padding:0.5rem 0.75rem')
  })

  it('makes links absolute, keeps fragments, and marks article links for WordPress only', () => {
    const content =
      '<p><a href="/cs/clanky/jiny" data-topiqu-article="a2">jiný</a> <a href="#postup">postup</a> <a href="mailto:info@example.com">mail</a> <a href="javascript:alert(1)">x</a></p><h2 id="postup">Postup</h2>'
    const wp = wordpress(content)
    expect(wp).toContain(`<a href="${origin}/cs/clanky/jiny" data-topiqu-article="a2">jiný</a>`)
    expect(wp).toContain('<a href="#postup">postup</a>')
    expect(wp).toContain('<a href="mailto:info@example.com">mail</a>')
    expect(wp).toContain('<h2 id="postup">Postup</h2>')
    expect(wp).not.toContain('javascript:')
    expect(shopify(content)).not.toContain('data-topiqu-article')
    expect(wordpress('<p data-topiqu-article="a2" class="prose">x</p>')).toBe('<p>x</p>')
  })

  it('follows the AI disclosure setting, as the blog does', () => {
    const figure =
      '<figure class="article-image"><img src="https://cdn.example/a.jpg" alt=""><figcaption><span data-ai-disclosure="">Ilustrační obrázek (AI)</span> — <a href="https://library.example">Library</a></figcaption></figure>'
    expect(wordpress(figure)).toContain('<figcaption>Ilustrační obrázek (AI) — <a href="https://library.example/">')
    const hidden = wordpress(figure, {}, false)
    expect(hidden).not.toContain('Ilustrační obrázek (AI)')
    expect(hidden).toContain('<figcaption><a href="https://library.example/">')
    expect(
      wordpress(
        '<p><img src="https://cdn.example/a.jpg"><br><small>Ilustrační obrázek (AI): Zahrada</small></p>',
        {},
        false,
      ),
    ).toContain('<small>Zahrada</small>')

    expect(wordpress('', { imageCredit: { kind: 'ai' } })).toContain('Ilustrační obrázek (AI)')
    expect(wordpress('', { imageCredit: { kind: 'ai' } }, false)).toBe('')
  })

  it('adds the summary, takeaways, FAQ, sources and cover credit in the article language', () => {
    const html = portableArticleHtml(
      article('<p>Body</p>', {
        language: 'de',
        answer: '<Antwort>',
        keyTakeaways: ['Punkt', ' '],
        faq: [{ question: 'Frage?', answer: 'Antwort.' }],
        sources: ['https://source.example/a', 'javascript:alert(1)', 'http://plain.example'],
        imageCredit: {
          kind: 'illustration',
          credit: { author: 'Artist', source: 'Library', license: 'CC BY 4.0', licenseUrl: 'https://license.example' },
        },
      }),
      { profile: EXPORT_PROFILES.wordpress, origin, discloseAi: true },
    )
    expect(html.indexOf('&lt;Antwort&gt;')).toBeLessThan(html.indexOf('<p>Body</p>'))
    expect(html).toContain('<h2>Das Wichtigste auf einen Blick</h2><ul><li>Punkt</li></ul>')
    expect(html).toContain('<h2>Häufig gestellte Fragen</h2><h3>Frage?</h3><p>Antwort.</p>')
    expect(html).toContain('<h2>Quellen</h2><ul><li><a href="https://source.example/a"')
    expect(html).not.toMatch(/javascript:|plain\.example/)
    expect(html).toContain('Symbolfoto: ')
    expect(html).toContain('CC BY 4.0')
    expect(wordpress('', { imageCredit: { kind: 'illustration' } })).toContain('Ilustrační obrázek')
  })

  it('falls back to English labels for an unknown language', () => {
    expect(
      portableArticleHtml(article(poll, { language: 'xx' }), {
        profile: EXPORT_PROFILES.wordpress,
        origin,
        discloseAi: true,
      }),
    ).toContain('Vote in the poll on our blog')
  })

  it('drives every difference from the profile, so a new host is a new profile', () => {
    const content = `${poll}<aside data-type="callout" data-tone="tip" aria-label="Tip"><p>Text</p></aside>${youtube}<table><tr><td>A</td></tr></table>`
    expect(portableArticleHtml(article(content), { profile: EXPORT_PROFILES.html, origin, discloseAi: true })).toBe(
      shopify(content),
    )

    const plain = portableArticleHtml(article(content), { profile: EXPORT_PROFILES.plain, origin, discloseAi: true })
    expect(plain).not.toMatch(/class=|style=|<iframe/)
    expect(plain).toContain('<p><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=42s">')
    expect(plain).toContain('<p><strong>Tip</strong></p>')
    expect(plain).toContain('<table><tbody><tr><td>A</td></tr></tbody></table>')

    // A host with its own stylesheet and no core classes, e.g. a future Ghost integration.
    const ghost = portableArticleHtml(
      article(`<figure class="article-image" data-align="float-right"><img src="/a.jpg"></figure>${youtube}`),
      { profile: { styling: 'classes', video: 'player', articleIds: false }, origin, discloseAi: true },
    )
    expect(ghost).toContain('<figure class="topiqu-figure topiqu-figure--float-right">')
    expect(ghost).toContain('width="560" height="315"')
    expect(ghost).not.toContain('alignright')
  })

  it('exports Markdown from the plain profile, appendices included', async () => {
    vi.stubGlobal('applyMediaAttributions', async (_site: string, content: string) => content)
    vi.stubGlobal('resolveArticleLinks', async (_db: unknown, content: string) => content)
    vi.stubGlobal('resolveProductCards', async (_db: unknown, content: string) => content)
    vi.stubGlobal('contentToMarkdown', (await import('../../server/utils/articleMarkdown')).contentToMarkdown)

    const markdown = await exportArticleMarkdown(
      {} as never,
      article(
        `<p>Úvod</p>${poll}<figure class="article-image"><img src="/a.jpg" alt="Kompost"><figcaption>Foto</figcaption></figure>`,
        {
          faq: [{ question: 'Proč?', answer: 'Protože.' }],
        },
      ),
      { id: 'site-1', domain: 'tenant.example', discloseAiContent: true },
    )

    expect(markdown).toContain('**Kam na dovolenou?**\n\n- Hory\n- Moře')
    expect(markdown).toContain(`[Hlasovat v anketě na našem blogu →](${articleUrl})`)
    expect(markdown).toContain(`![Kompost](${origin}/a.jpg)\n\n*Foto*`)
    expect(markdown).toContain('## Časté otázky\n\n### Proč?\n\nProtože.')
    vi.unstubAllGlobals()
  })

  it('resolves credits, article links and products against the article site before converting', async () => {
    const db = {}
    const resolveArticleLinks = vi.fn(async (_db: unknown, content: string, _options: unknown) =>
      content.replace('/cs/clanky/old', '/cs/clanky/new'),
    )
    const resolveProductCards = vi.fn(async (_db: unknown, content: string, _options: unknown) => content)
    vi.stubGlobal(
      'applyMediaAttributions',
      vi.fn(async (_site: string, content: string) => `${content}<p>credited</p>`),
    )
    vi.stubGlobal('resolveArticleLinks', resolveArticleLinks)
    vi.stubGlobal('resolveProductCards', resolveProductCards)

    const html = await exportArticleHtml(
      db as never,
      article('<p><a href="/cs/clanky/old">odkaz</a></p>'),
      { id: 'site-1', domain: 'tenant.example', discloseAiContent: false },
      'wordpress',
    )

    expect(html).toBe(`<p><a href="${origin}/cs/clanky/new">odkaz</a></p><p>credited</p>`)
    expect(resolveArticleLinks).toHaveBeenCalledWith(db, expect.any(String), {
      clientSiteId: 'site-1',
      language: 'cs',
      tenantDomain: 'tenant.example',
      markArticles: true,
    })
    expect(resolveProductCards).toHaveBeenCalledWith(db, expect.any(String), {
      clientSiteId: 'site-1',
      campaign: 'clanek',
    })
    vi.unstubAllGlobals()
  })
})

beforeEach(stubImports)
