import type { Element } from 'domhandler'
import type { Cheerio, CheerioAPI } from 'cheerio'
import type { Language } from '~~/generated/zenstack/models'

import { load } from 'cheerio'

/** What an export reads from an article; the body is the stored one, resolved or not. */
export interface PortableArticle {
  id: string
  slug: string
  language: string
  content: string
  imageCredit: unknown
  answer: string | null
  keyTakeaways: string[]
  faq: unknown
  sources: string[]
}

export interface PortableSite {
  id: string
  domain: string
  /** The tenant's AI disclosure switch: off hides the labels the blog hides too. */
  discloseAiContent: boolean
}

interface ExportLabels {
  photo: string
  illustration: string
  illustrative: string
  ai: string
  faq: string
  sources: string
  takeaways: string
  vote: string
  quiz: string
  quizTitle: string
  product: string
  from: string
}

/**
 * The blog's own reader wording (`articles.*` in each locale), plus the two links that send a
 * reader back to the blog. Kept here rather than in `reader.json`: those files hold exactly the
 * keys public pages render, and these strings end up on someone else's site.
 */
const LABELS: Record<Language, ExportLabels> = {
  en: {
    photo: 'Photo: {author}',
    illustration: 'Illustrative photo: {author}',
    illustrative: 'Illustrative image',
    ai: 'Illustrative image (AI)',
    faq: 'Frequently asked questions',
    sources: 'Sources',
    takeaways: 'Key takeaways',
    vote: 'Vote in the poll on our blog',
    quiz: 'Take the quiz on our blog',
    quizTitle: 'Quiz',
    product: 'View product',
    from: 'from {price}',
  },
  cs: {
    photo: 'Foto: {author}',
    illustration: 'Ilustrační foto: {author}',
    illustrative: 'Ilustrační obrázek',
    ai: 'Ilustrační obrázek (AI)',
    faq: 'Časté otázky',
    sources: 'Zdroje',
    takeaways: 'Klíčové body',
    vote: 'Hlasovat v anketě na našem blogu',
    quiz: 'Vyzkoušet kvíz na našem blogu',
    quizTitle: 'Kvíz',
    product: 'Zobrazit produkt',
    from: 'od {price}',
  },
  de: {
    photo: 'Foto: {author}',
    illustration: 'Symbolfoto: {author}',
    illustrative: 'Illustrationsbild',
    ai: 'Illustrationsbild (KI)',
    faq: 'Häufig gestellte Fragen',
    sources: 'Quellen',
    takeaways: 'Das Wichtigste auf einen Blick',
    vote: 'In unserem Blog abstimmen',
    quiz: 'Quiz in unserem Blog lösen',
    quizTitle: 'Quiz',
    product: 'Produkt ansehen',
    from: 'ab {price}',
  },
  fr: {
    photo: 'Photo : {author}',
    illustration: "Photo d'illustration : {author}",
    illustrative: "Image d'illustration",
    ai: "Image d'illustration (IA)",
    faq: 'Questions fréquentes',
    sources: 'Sources',
    takeaways: 'Points clés',
    vote: 'Voter sur notre blog',
    quiz: 'Faire le quiz sur notre blog',
    quizTitle: 'Quiz',
    product: 'Voir le produit',
    from: 'à partir de {price}',
  },
  es: {
    photo: 'Foto: {author}',
    illustration: 'Foto ilustrativa: {author}',
    illustrative: 'Imagen ilustrativa',
    ai: 'Imagen ilustrativa (IA)',
    faq: 'Preguntas frecuentes',
    sources: 'Fuentes',
    takeaways: 'Puntos clave',
    vote: 'Votar en nuestro blog',
    quiz: 'Hacer el cuestionario en nuestro blog',
    quizTitle: 'Cuestionario',
    product: 'Ver producto',
    from: 'desde {price}',
  },
  it: {
    photo: 'Foto: {author}',
    illustration: 'Foto illustrativa: {author}',
    illustrative: 'Immagine illustrativa',
    ai: 'Immagine illustrativa (IA)',
    faq: 'Domande frequenti',
    sources: 'Fonti',
    takeaways: 'Punti chiave',
    vote: 'Vota sul nostro blog',
    quiz: 'Fai il quiz sul nostro blog',
    quizTitle: 'Quiz',
    product: 'Vedi prodotto',
    from: 'da {price}',
  },
  pl: {
    photo: 'Zdjęcie: {author}',
    illustration: 'Zdjęcie ilustracyjne: {author}',
    illustrative: 'Obraz ilustracyjny',
    ai: 'Obraz ilustracyjny (AI)',
    faq: 'Często zadawane pytania',
    sources: 'Źródła',
    takeaways: 'Najważniejsze wnioski',
    vote: 'Zagłosuj na naszym blogu',
    quiz: 'Rozwiąż quiz na naszym blogu',
    quizTitle: 'Quiz',
    product: 'Zobacz produkt',
    from: 'od {price}',
  },
  sk: {
    photo: 'Foto: {author}',
    illustration: 'Ilustračné foto: {author}',
    illustrative: 'Ilustračný obrázok',
    ai: 'Ilustračný obrázok (AI)',
    faq: 'Časté otázky',
    sources: 'Zdroje',
    takeaways: 'Kľúčové body',
    vote: 'Hlasovať v ankete na našom blogu',
    quiz: 'Vyskúšať kvíz na našom blogu',
    quizTitle: 'Kvíz',
    product: 'Zobraziť produkt',
    from: 'od {price}',
  },
  nl: {
    photo: 'Foto: {author}',
    illustration: 'Illustratieve foto: {author}',
    illustrative: 'Illustratieve afbeelding',
    ai: 'Illustratieve afbeelding (AI)',
    faq: 'Veelgestelde vragen',
    sources: 'Bronnen',
    takeaways: 'Belangrijkste punten',
    vote: 'Stem op onze blog',
    quiz: 'Doe de quiz op onze blog',
    quizTitle: 'Quiz',
    product: 'Bekijk product',
    from: 'vanaf {price}',
  },
  pt: {
    photo: 'Fotografia: {author}',
    illustration: 'Fotografia ilustrativa: {author}',
    illustrative: 'Imagem ilustrativa',
    ai: 'Imagem ilustrativa (IA)',
    faq: 'Perguntas frequentes',
    sources: 'Fontes',
    takeaways: 'Pontos-chave',
    vote: 'Votar no nosso blog',
    quiz: 'Fazer o quiz no nosso blog',
    quizTitle: 'Quiz',
    product: 'Ver produto',
    from: 'a partir de {price}',
  },
}

const labelsFor = (language: string) => LABELS[language as Language] ?? LABELS.en

/**
 * What a host keeps, as capabilities rather than names, so a new integration is a new entry in
 * `EXPORT_PROFILES` and not a new branch in the conversion.
 */
export interface ExportProfile {
  /**
   * `classes` for a host that loads our stylesheet (the Topiqu Sync plugin), `inline` styles for a
   * host that keeps no classes, `none` for bare structure.
   */
  styling: 'classes' | 'inline' | 'none'
  /** YouTube as a bare watch URL the host embeds itself (oEmbed), our player, or a plain link. */
  video: 'url' | 'player' | 'link'
  /** Keeps `data-topiqu-article` on article links, for a host that points them at its own copies. */
  articleIds: boolean
  /**
   * Product cards keep `data-topiqu-*` markers that `public/embed/cards.js` refreshes with today's
   * price and stock. The host loads the script; a body never carries one.
   */
  cards?: boolean
  /** The host's own classes, added next to ours so its theme styles them too (`classes` only). */
  hostClasses?: Partial<Record<'floatLeft' | 'floatRight' | 'center' | 'table' | 'button', string>>
}

export const EXPORT_PROFILES = {
  // Topiqu Sync 1.1.0 ships the stylesheet for these classes: renaming one unstyles every site
  // that has not updated the plugin. `tests/server/wordpressPlugin.test.ts` holds the two together.
  wordpress: {
    styling: 'classes',
    video: 'url',
    articleIds: true,
    // WordPress strips scripts from post content, so Topiqu Sync 1.2.0 enqueues its own copy.
    cards: true,
    hostClasses: {
      floatLeft: 'alignleft',
      floatRight: 'alignright',
      center: 'aligncenter',
      table: 'wp-block-table',
      button: 'wp-element-button',
    },
  },
  // No live cards: Shopify drops data attributes from an article body, so the script would find none.
  shopify: { styling: 'inline', video: 'player', articleIds: false },
  /** `format=html` in the API: any website, no stylesheet needed. The integrator adds the script. */
  html: { styling: 'inline', video: 'player', articleIds: false, cards: true },
  /** Structure only: what `format=markdown` converts. */
  plain: { styling: 'none', video: 'link', articleIds: false },
} as const satisfies Record<string, ExportProfile>

/** Where an exported body is going. */
export type ExportChannel = keyof typeof EXPORT_PROFILES

/** Inline looks for `styling: 'inline'`; `classes` gets the same look from the plugin stylesheet. */
const STYLE = {
  callout:
    'margin:2rem 0;padding:0.875rem 1.25rem;border-left:3px solid {color};border-radius:0 8px 8px 0;background:#f6f7f9',
  calloutLabel:
    'margin:0 0 0.25rem;color:#6b7280;font-size:0.75em;font-weight:600;letter-spacing:0.06em;text-transform:uppercase',
  prosCons:
    'display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:1.25rem 2rem;margin:2rem 0;padding:1.25rem 1.5rem;border:1px solid #e5e7eb;border-radius:12px',
  prosConsTitle: 'grid-column:1/-1;margin:0',
  prosConsLabel:
    'margin:0;color:{color};font-size:0.75em;font-weight:600;letter-spacing:0.06em;text-transform:uppercase',
  figure: 'max-width:100%;margin:1.5rem auto',
  figureLeft: 'margin:1.5rem auto 1.5rem 0',
  figureRight: 'margin:1.5rem 0 1.5rem auto',
  floatLeft: 'float:left;max-width:50%;margin:0.375rem 1.5rem 1rem 0',
  floatRight: 'float:right;max-width:50%;margin:0.375rem 0 1rem 1.5rem',
  image: 'display:block;width:100%;height:auto;border-radius:12px',
  caption: 'padding-top:0.5rem;color:#6b7280;font-size:0.875em;text-align:{align}',
  table: 'overflow-x:auto;margin:1.5rem 0',
  tableElement: 'width:100%;border-collapse:collapse',
  cell: 'padding:0.5rem 0.75rem;border:1px solid #e5e7eb;text-align:left;vertical-align:top',
  video: 'position:relative;height:0;margin:1.5rem 0;padding-bottom:56.25%;overflow:hidden',
  frame: 'position:absolute;top:0;left:0;width:100%;height:100%;border:0',
  card: 'margin:2rem 0;padding:1.25rem 1.5rem;border:1px solid #e5e7eb;border-radius:12px',
  cta: 'margin:2rem 0;padding:1.25rem 1.5rem;border-radius:12px;background:#f6f7f9;border-left:3px solid {color}',
  button:
    'display:inline-block;padding:0.5rem 1rem;border-radius:8px;background:{color};color:#fff;font-weight:600;text-decoration:none',
  productImage: 'display:block;width:96px;height:96px;object-fit:contain;border-radius:8px;margin-bottom:0.75rem',
} as const

const TONE_COLOR: Record<string, string> = {
  note: '#2563eb',
  tip: '#16a34a',
  warning: '#d97706',
  accent: '#111827',
  info: '#2563eb',
  pros: '#16a34a',
  cons: '#dc2626',
}

/** Image alignment: our class, the host's class (if it has one), the inline look and the caption side. */
const FIGURE_ALIGN = {
  'float-left': { host: 'floatLeft', style: STYLE.floatLeft, caption: 'left' },
  'float-right': { host: 'floatRight', style: STYLE.floatRight, caption: 'right' },
  left: { host: null, style: STYLE.figureLeft, caption: 'left' },
  right: { host: null, style: STYLE.figureRight, caption: 'right' },
  center: { host: 'center', style: STYLE.figure, caption: 'center' },
} as const

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/{(\w+)}/g, (match, key: string) => values[key] ?? match)

const parseJson = (value: string | undefined): unknown => {
  try {
    return JSON.parse(value || '[]')
  } catch {
    return []
  }
}

/** A link the reader can follow from someone else's site. Fragments stay, so a table of contents keeps working. */
const portableHref = (value: string | undefined, origin: string) => {
  const trimmed = value?.trim() ?? ''
  if (trimmed.startsWith('#')) return trimmed
  try {
    const url = new URL(trimmed, origin)
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

/** Media loads on the host's https page, so anything else would be blocked as mixed content. */
const portableSrc = (value: string | undefined, origin: string) => {
  try {
    const url = new URL(value?.trim() ?? '', origin)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** What the embed script reads: the card and where to ask, then the two texts it rewrites. */
const CARD_MARKERS = new Set([
  'data-topiqu-product',
  'data-topiqu-from',
  'data-topiqu-host',
  'data-topiqu-lang',
  'data-topiqu-name',
  'data-topiqu-price',
])

/** "from 349 Kč" in the article's language, as a card prints it. */
export const productPriceLabel = (price: string | null, currency: string | null, language: string) => {
  const formatted = formatPrice(price, currency, language)
  return formatted ? fill(labelsFor(language).from, { price: formatted }) : null
}

const formatPrice = (price: string | null, currency: string | null, language: string) => {
  if (!price || !currency) return null
  try {
    return new Intl.NumberFormat(languageTag(language), { style: 'currency', currency }).format(Number(price))
  } catch {
    return null
  }
}

/**
 * The stored body as HTML another CMS can show on its own: every Topiqu block becomes plain
 * markup, interactive ones a static version with a link back to the article, and relative URLs
 * absolute. Pure, so the API, the WordPress feed and the Shopify export cannot drift; run
 * `resolvePortableContent` first for live product facts, credits and article links.
 */
export const portableArticleHtml = (
  article: PortableArticle,
  { profile, origin, discloseAi }: { profile: ExportProfile; origin: string; discloseAi: boolean },
) => {
  const text = labelsFor(article.language)
  const host = profile.hostClasses ?? {}
  const hostClasses = new Set(Object.values(host))
  const articleUrl = new URL(articlePath(article.language as Language, article.slug), origin).href
  const $ = load(sanitizeHtml(article.content), null, false)

  /** The one look in the form the host keeps: our classes, inline style, or nothing. */
  const decorate = (node: Cheerio<Element>, classes: string, style: string) => {
    if (profile.styling === 'classes') return classes ? node.addClass(classes) : node
    if (profile.styling === 'none' || !style) return node
    const current = node.attr('style')?.trim().replace(/;$/, '')
    return node.attr('style', current ? `${current};${style}` : style)
  }
  /** `decorate` for markup written as a string. */
  const look = (classes: string, style = '') =>
    profile.styling === 'classes' && classes
      ? ` class="${classes}"`
      : profile.styling === 'inline' && style
        ? ` style="${style}"`
        : ''
  const withHost = (classes: string, key: keyof NonNullable<ExportProfile['hostClasses']>) =>
    host[key] ? `${classes} ${host[key]}` : classes
  const block = (classes: string, style: string, html: string) =>
    decorate($('<div></div>').html(html) as Cheerio<Element>, classes, style)
  const backLink = (label: string) =>
    `<p${look('topiqu-embed__link')}><a href="${escapeHtml(articleUrl)}">${escapeHtml(label)} →</a></p>`

  $('script, style, form, button, input, select, textarea, poll').remove()
  // Only a card built below may carry the markers: the embed script asks the host they name.
  for (const marker of CARD_MARKERS) $(`[${marker}]`).removeAttr(marker)
  transformDisclosure($, discloseAi)

  // A vote and a quiz answer post to the blog, so elsewhere the reader sees the question and goes there to answer.
  $('div[data-type="poll"]').each((_, element) => {
    const node = $(element)
    const question = node.attr('data-question')?.trim()
    if (!node.attr('data-poll-id') || !question) return void node.remove()
    const options = normalizePollOptions(parseJson(node.attr('data-options')))
    node.replaceWith(
      block(
        'topiqu-poll',
        STYLE.card,
        `<p><strong>${escapeHtml(question)}</strong></p><ul>${options.map((option) => `<li>${escapeHtml(option.label)}</li>`).join('')}</ul>${backLink(text.vote)}`,
      ),
    )
  })

  // Options without the correct flags: the answers belong to the quiz on the blog.
  $('div[data-type="quiz"]').each((_, element) => {
    const node = $(element)
    const quiz = readQuizAttrs((name) => node.attr(name))
    const questions = scorableQuizQuestions(quiz)
    if (!quiz.quizId || !questions.length) return void node.remove()
    node.replaceWith(
      block(
        'topiqu-quiz',
        STYLE.card,
        `<p><strong>${escapeHtml(quiz.title || text.quizTitle)}</strong></p>${questions
          .map(
            (question, index) =>
              `<p>${index + 1}. ${escapeHtml(question.question)}</p><ul>${question.options.map((option) => `<li>${escapeHtml(option.label)}</li>`).join('')}</ul>`,
          )
          .join('')}${backLink(text.quiz)}`,
      ),
    )
  })

  // Same rule as the blog: a CTA without a usable link would be a dead button, so it goes.
  $('div[data-type="cta"]').each((_, element) => {
    const node = $(element)
    const cta = readCta((name) => node.attr(name) ?? null)
    const href = cta && portableHref(cta.url, origin)
    if (!cta || !href) return void node.remove()
    const color = TONE_COLOR[cta.tone]!
    node.replaceWith(
      block(
        `topiqu-cta topiqu-cta--${cta.tone}`,
        fill(STYLE.cta, { color }),
        `<p><strong>${escapeHtml(cta.title)}</strong></p>${cta.text ? `<p>${escapeHtml(cta.text)}</p>` : ''}<p><a href="${escapeHtml(href)}"${look(withHost('topiqu-cta__button', 'button'), fill(STYLE.button, { color }))}>${escapeHtml(cta.label)}</a></p>`,
      ),
    )
  })

  $('div[data-type="product"]').each((_, element) => {
    const node = $(element)
    const product = readProductCard((name) => node.attr(name) ?? null)
    if (!product) return void node.replaceWith(node.contents())
    const price = productPriceLabel(product.price, product.currency, article.language)
    const image = product.imageUrl
      ? `<img src="${escapeHtml(product.imageUrl)}" alt="" width="96" height="96"${look('topiqu-product__image', STYLE.productImage)}>`
      : ''
    const card = block(
      'topiqu-product',
      STYLE.card,
      `${image}<p><strong data-topiqu-name>${escapeHtml(product.name)}</strong></p>${price ? `<p data-topiqu-price${look('topiqu-product__price')}>${escapeHtml(price)}</p>` : ''}<p><a href="${escapeHtml(product.url)}" rel="noopener">${escapeHtml(text.product)} →</a></p>`,
    )
    if (profile.cards)
      card.attr({
        'data-topiqu-product': product.productId,
        'data-topiqu-from': article.id,
        'data-topiqu-host': new URL(origin).host,
        'data-topiqu-lang': article.language,
      })
    node.replaceWith(card)
  })

  transformVideos($, profile)

  $('aside[data-type="callout"]').each((_, element) => {
    const node = $(element) as Cheerio<Element>
    const tone = isCalloutTone(node.attr('data-tone')) ? node.attr('data-tone')! : 'note'
    // The blog prints the label from `aria-label`; hosts don't, so it becomes the text it stands for.
    const label = node.attr('aria-label')?.trim()
    node.removeAttr('aria-label')
    if (label)
      node.prepend(`<p${look('topiqu-callout__label', STYLE.calloutLabel)}><strong>${escapeHtml(label)}</strong></p>`)
    decorate(node, `topiqu-callout topiqu-callout--${tone}`, fill(STYLE.callout, { color: TONE_COLOR[tone]! }))
  })

  $('div[data-type="pros-cons"]').each((_, element) => {
    const node = $(element) as Cheerio<Element>
    decorate(node, 'topiqu-proscons', STYLE.prosCons)
    node.children('p[data-pros-cons-title]').each((_, title) => {
      const heading = $(title) as Cheerio<Element>
      if (!heading.text().trim()) return void heading.remove()
      heading.html(`<strong>${heading.html()}</strong>`)
      decorate(heading, 'topiqu-proscons__title', STYLE.prosConsTitle)
    })
    node.children('div[data-side]').each((_, sideElement) => {
      const side = $(sideElement) as Cheerio<Element>
      const kind = side.attr('data-side') === 'cons' ? 'cons' : 'pros'
      decorate(side, `topiqu-proscons__side topiqu-proscons__side--${kind}`, '')
      const label = side.children('p').first() as Cheerio<Element>
      label.html(`<strong>${label.html()}</strong>`)
      decorate(label, 'topiqu-proscons__label', fill(STYLE.prosConsLabel, { color: TONE_COLOR[kind]! }))
    })
  })

  $('figure.article-image').each((_, element) => {
    const node = $(element) as Cheerio<Element>
    const stored = node.attr('data-align') ?? ''
    const align = stored in FIGURE_ALIGN ? (stored as keyof typeof FIGURE_ALIGN) : 'center'
    const { host: hostKey, style, caption } = FIGURE_ALIGN[align]
    const classes = `topiqu-figure topiqu-figure--${align}`
    decorate(node, hostKey ? withHost(classes, hostKey) : classes, style)
    node.find('img').each((_, img) => void decorate($(img) as Cheerio<Element>, '', STYLE.image))
    node
      .children('figcaption')
      .each((_, item) => void decorate($(item) as Cheerio<Element>, '', fill(STYLE.caption, { align: caption })))
  })

  // Wide tables scroll inside their own box instead of widening the host's page.
  $('table').each((_, element) => {
    const table = $(element) as Cheerio<Element>
    if (profile.styling === 'none') return
    if (profile.styling === 'classes')
      return void table.wrap(`<figure class="${withHost('topiqu-table', 'table')}"></figure>`)
    decorate(table, '', STYLE.tableElement)
    table.find('th, td').each((_, cell) => void decorate($(cell) as Cheerio<Element>, '', STYLE.cell))
    table.wrap(`<div style="${STYLE.table}"></div>`)
  })

  $('a[href]').each((_, element) => {
    const node = $(element)
    const href = portableHref(node.attr('href'), origin)
    if (href) node.attr('href', href)
    else node.removeAttr('href')
  })
  $('img[src], iframe[src]').each((_, element) => {
    const node = $(element)
    const src = portableSrc(node.attr('src'), origin)
    if (src) node.attr('src', src)
    else node.remove()
  })

  // Editor and blog attributes mean nothing elsewhere. A host that maps article links keeps the
  // article id; the Topiqu Sync plugin turns it into the local permalink once that article is imported.
  $('*').each((_, element) => {
    if (!('attribs' in element)) return
    for (const attribute of Object.keys(element.attribs || {})) {
      if (attribute === 'data-topiqu-article' && profile.articleIds && element.tagName === 'a') continue
      if (profile.cards && CARD_MARKERS.has(attribute)) continue
      if (attribute.startsWith('data-') || ['colwidth', 'contenteditable'].includes(attribute))
        $(element).removeAttr(attribute)
    }
    const node = $(element)
    const classes =
      profile.styling === 'classes'
        ? (node.attr('class') ?? '')
            .split(/\s+/)
            .filter((name) => /^topiqu-[\w-]+$/.test(name) || hostClasses.has(name))
        : []
    if (classes.length) node.attr('class', classes.join(' '))
    else node.removeAttr('class')
  })

  const parts: string[] = []
  if (article.answer?.trim())
    parts.push(`<p${look('topiqu-answer')}><strong>${escapeHtml(article.answer.trim())}</strong></p>`)
  const takeaways = article.keyTakeaways.filter((item) => item.trim())
  if (takeaways.length)
    parts.push(
      `<h2>${escapeHtml(text.takeaways)}</h2><ul>${takeaways.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`,
    )
  parts.push($.html())
  const faq = readFaq(article.faq)
  if (faq.length)
    parts.push(
      `<h2>${escapeHtml(text.faq)}</h2>${faq.map((entry) => `<h3>${escapeHtml(entry.question)}</h3><p>${escapeHtml(entry.answer)}</p>`).join('')}`,
    )
  const sources = article.sources.filter((source) => URL.parse(source)?.protocol === 'https:')
  if (sources.length)
    parts.push(
      `<h2>${escapeHtml(text.sources)}</h2><ul>${sources.map((source) => `<li><a href="${escapeHtml(source)}" rel="noopener noreferrer">${escapeHtml(source)}</a></li>`).join('')}</ul>`,
    )
  const credit = coverCreditLine(article.imageCredit as CoverCredit | null, text, discloseAi)
  if (credit) parts.push(`<p${look('topiqu-credit')}><small>${credit}</small></p>`)

  return sanitizeHtml(parts.join('\n'))
}

/** The cover's line, as the blog prints it under the cover: an AI label, a credit, or a bare "illustrative". */
const coverCreditLine = (cover: CoverCredit | null, text: ExportLabels, discloseAi: boolean) => {
  if (cover?.credit && typeof cover.credit.source === 'string')
    return renderCredit(cover.credit, cover.kind === 'illustration' ? text.illustration : text.photo)
  if (cover?.kind === 'ai') return discloseAi ? escapeHtml(text.ai) : ''
  if (cover?.kind === 'illustration') return escapeHtml(text.illustrative)
  return ''
}

/**
 * The AI label is a `<span data-ai-disclosure>` (older bodies: a text prefix in a `<small>`).
 * With disclosure off it goes, as on the blog; the dash that joined it to a credit goes with it.
 */
const transformDisclosure = ($: CheerioAPI, discloseAi: boolean) => {
  const labels = $('span[data-ai-disclosure]')
  if (discloseAi) {
    labels.each((_, element) => void $(element).replaceWith($(element).contents()))
    return
  }
  labels.each((_, element) => {
    const parent = $(element).parent()
    $(element).remove()
    parent.html((parent.html() ?? '').replace(/^\s*—\s*/, ''))
  })
  $('small').each((_, element) => {
    const node = $(element)
    node.html((node.html() ?? '').replace(/^\s*(?:Illustrative image \(AI\)|Ilustrační obrázek \(AI\)):\s*/i, ''))
  })
  $('figcaption, small').each((_, element) => {
    if (!$(element).text().trim() && !$(element).children().length) $(element).remove()
  })
}

/**
 * YouTube only: the editor allows nothing else in an iframe. `url` suits hosts that embed a bare
 * URL on its own line (WordPress drops iframes from post content but runs oEmbed); `player` is
 * the privacy-enhanced player, held at 16:9 by inline style where the host keeps style; `link`
 * is for places that play nothing, such as Markdown or e-mail.
 */
const transformVideos = ($: CheerioAPI, profile: ExportProfile) => {
  $('iframe').each((_, element) => {
    const frame = $(element)
    const wrapper = frame.closest('[data-youtube-video]')
    const target = wrapper.length ? wrapper : frame
    const src = frame.attr('src') ?? ''
    const id = youtubeVideoId(src)
    if (!id) return void target.remove()
    const start = Math.floor(Number(URL.parse(src)?.searchParams.get('start')) || 0)
    const watch = `https://www.youtube.com/watch?v=${id}${start ? `&amp;t=${start}s` : ''}`
    if (profile.video === 'url') return void target.replaceWith(`<p>${watch}</p>`)
    if (profile.video === 'link') return void target.replaceWith(`<p><a href="${watch}">${watch}</a></p>`)
    const player = `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`
    const title = escapeHtml(frame.attr('title') || 'YouTube')
    target.replaceWith(
      profile.styling === 'inline'
        ? `<div style="${STYLE.video}"><iframe src="${player}" title="${title}" style="${STYLE.frame}" allowfullscreen></iframe></div>`
        : `<iframe src="${player}" title="${title}" width="560" height="315" allowfullscreen></iframe>`,
    )
  })
  $('figure.article-video').each((_, element) => {
    const node = $(element) as Cheerio<Element>
    if (!node.find('iframe, p').length) return void node.remove()
    if (profile.styling === 'classes') node.addClass('topiqu-video')
    else if (profile.styling === 'inline')
      node.children('figcaption').attr('style', fill(STYLE.caption, { align: 'center' }))
  })
}

type ExportDb = Parameters<typeof resolveArticleLinks>[0] & Parameters<typeof resolveProductCards>[0]

/**
 * What the blog resolves at render, resolved for an export: media credits, links to other
 * articles (current slug, unpublished ones unwrapped, each marked with its article id) and
 * product cards with today's price and stock.
 */
export const resolvePortableContent = async (
  db: ExportDb,
  article: Pick<PortableArticle, 'content' | 'language' | 'slug'>,
  site: Pick<PortableSite, 'id' | 'domain'>,
  { utm = true }: { utm?: boolean } = {},
) =>
  resolveProductCards(
    db,
    await resolveArticleLinks(db, await applyMediaAttributions(site.id, article.content), {
      clientSiteId: site.id,
      language: article.language as Language,
      tenantDomain: site.domain,
      markArticles: true,
    }),
    { clientSiteId: site.id, ...(utm ? { campaign: article.slug } : {}) },
  )

/** The article body as a host should store it. `site` must be the article's own publication. */
export const exportArticleHtml = async (
  db: ExportDb,
  article: PortableArticle,
  site: PortableSite,
  channel: ExportChannel,
) =>
  portableArticleHtml(
    // Markdown is what answer engines read and cite, so its product links stay canonical.
    { ...article, content: await resolvePortableContent(db, article, site, { utm: channel !== 'plain' }) },
    { profile: EXPORT_PROFILES[channel], origin: `https://${site.domain}`, discloseAi: site.discloseAiContent },
  )

/** The same export as Markdown: the `plain` profile, converted by the `.md` routes' converter. */
export const exportArticleMarkdown = async (db: ExportDb, article: PortableArticle, site: PortableSite) =>
  contentToMarkdown(await exportArticleHtml(db, article, site, 'plain'))
