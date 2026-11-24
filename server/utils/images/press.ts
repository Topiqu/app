import * as cheerio from 'cheerio'
import { createHash } from 'node:crypto'

const terms = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\biv\b/g, '4')
    .match(/[a-z0-9]+/g) ?? []

const ignored = new Set(['the', 'official', 'screenshot', 'image', 'photo', 'gameplay', 'game', 'new'])
const rasterType = /^(?:image\/jpeg|image\/png|image\/webp|image\/avif)$/i

const imageUrl = (raw: string | undefined, source: string) => {
  if (!raw) return null
  try {
    const url = new URL(raw, source)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
    // Plural folders too: a shop's menu icons (`/images/icons/cart.svg`) used up the downloads before its photos.
    if (/\b(?:logos?|icons?|avatars?|favicons?|sprites?|tracking|pixel)\b|\.svg$/i.test(url.pathname)) return null
    return url.href
  } catch {
    return null
  }
}

const linkedHttpsUrl = (raw: string | undefined, source: string) => {
  if (!raw) return null
  try {
    const url = new URL(raw, source)
    return url.protocol === 'https:' && !url.port && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

const relatedHost = (asset: string, page: URL) => {
  const host = new URL(asset).hostname
  if (host === page.hostname || host.endsWith(`.${page.hostname}`) || page.hostname.endsWith(`.${host}`)) return true
  const pageParts = page.hostname.split('.')
  const assetParts = host.split('.')
  return pageParts.slice(-2).join('.') === assetParts.slice(-2).join('.')
}

/** A Creative Commons deed URL names its licence exactly; link text often does not. */
export const ccLicenseName = (href: string | undefined) => {
  const path = href?.match(/creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)(?:\/(\d\.\d))?/i)
  if (!path) return undefined
  const [, kind, code, version] = path
  if (kind!.toLowerCase() === 'publicdomain')
    return code!.toLowerCase() === 'zero' ? `CC0 ${version ?? '1.0'}` : 'Public Domain Mark'
  return ['CC', code!.toUpperCase(), version].filter(Boolean).join(' ')
}

type JsonLdImage = { url: string; license?: string; licenseUrl?: string }

/** schema.org lets an ImageObject declare its own `license`, which beats any page-wide claim. */
const jsonLdImages = (value: unknown): JsonLdImage[] => {
  if (Array.isArray(value)) return value.flatMap(jsonLdImages)
  if (!value || typeof value !== 'object') return []
  const record = value as Record<string, unknown>
  const license = typeof record.license === 'string' ? ccLicenseName(record.license) : undefined
  const licenseUrl = license ? (record.license as string) : undefined
  const own = ['image', 'contentUrl', 'thumbnailUrl'].flatMap((key): JsonLdImage[] => {
    const item = record[key]
    if (typeof item === 'string') return [{ url: item, license, licenseUrl }]
    const url = item && typeof item === 'object' ? (item as Record<string, unknown>).url : null
    if (typeof url === 'string') return [{ url }]
    return []
  })
  return [...own, ...Object.values(record).flatMap(jsonLdImages)]
}

const declaresProduct = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(declaresProduct)
  if (!value || typeof value !== 'object') return false
  const type = (value as Record<string, unknown>)['@type']
  return [type].flat().includes('Product') || Object.values(value).some(declaresProduct)
}

/** Parse only assets explicitly embedded by a provider-verified official page. Asset hosts may be
 * separate CDNs; trust comes from the first-party page reference, not a global publisher list. */
export const parsePressImages = (html: string, source: string): StockImage[] => {
  const page = new URL(source)
  const $ = cheerio.load(html)
  const title = $('meta[property="og:title"]').attr('content')?.trim() || $('h1').first().text().trim()
  const site = $('meta[property="og:site_name"]').attr('content')?.trim() || page.hostname.replace(/^www\./, '')
  let productPage = /^product\b/i.test($('meta[property="og:type"]').attr('content')?.trim() ?? '')
  const licenseLink = $('a[rel~="license"], link[rel~="license"]').first()
  const licenseUrl = linkedHttpsUrl(licenseLink.attr('href'), source) ?? undefined
  const pageLicense = ccLicenseName(licenseUrl) ?? (licenseLink.text().replace(/\s+/g, ' ').trim() || undefined)
  const candidates: Array<{
    raw?: string
    alt?: string
    priority: number
    publisherDeclared?: boolean
    license?: string
    licenseUrl?: string
  }> = [
    {
      raw: $('meta[property="og:image"]').attr('content'),
      alt: $('meta[property="og:image:alt"]').attr('content'),
      priority: 3,
      publisherDeclared: true,
    },
    {
      raw: $('meta[name="twitter:image"]').attr('content'),
      alt: $('meta[name="twitter:image:alt"]').attr('content'),
      priority: 2,
      publisherDeclared: true,
    },
    { raw: $('link[rel="image_src"]').attr('href'), alt: title, priority: 2, publisherDeclared: true },
    {
      raw: $('link[rel="preload"][as="image"]').attr('href'),
      alt: title,
      priority: 2,
      publisherDeclared: true,
    },
  ]
  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      const data: unknown = JSON.parse($(element).text())
      productPage ||= declaresProduct(data)
      jsonLdImages(data).forEach(({ url: raw, license, licenseUrl }) =>
        candidates.push({ raw, alt: title, priority: 2, publisherDeclared: true, license, licenseUrl }),
      )
    } catch {
      // Invalid analytics JSON-LD does not invalidate the page's normal image metadata.
    }
  })
  $('img').each((_, element) => {
    const node = $(element)
    const srcset = node.attr('srcset')?.split(',').at(-1)?.trim().split(/\s+/)[0]
    const publisherDeclared =
      !!node.attr('data-download') ||
      /press|media|download|gallery|screenshot|key.?art|hero/i.test(
        `${node.attr('class') ?? ''} ${node.attr('id') ?? ''}`,
      )
    candidates.push({
      raw: node.attr('data-download') || node.attr('data-src') || srcset || node.attr('src'),
      alt: node.attr('alt')?.trim() || title,
      priority: publisherDeclared ? 2 : 1,
      publisherDeclared,
    })
  })
  $('a[download], a[href]').each((_, element) => {
    const node = $(element)
    const raw = node.attr('href')
    if (!raw) return
    const imageFile = /\.(?:jpe?g|png|webp|avif)(?:\?|#|$)/i.test(raw)
    const pressAsset =
      (node.is('[download]') || imageFile) &&
      /press|media|download|gallery|screenshot|key.?art|asset/i.test(
        `${node.attr('class') ?? ''} ${node.attr('id') ?? ''} ${node.text()} ${raw}`,
      )
    // A shop gallery links each photo's full size; the <img> it shows is often a 300 px preview.
    const fullSize =
      imageFile &&
      (node.find('img').length > 0 ||
        /lightbox|colorbox|fancybox|photoswipe|zoom|product/i.test(
          `${node.attr('class') ?? ''} ${node.attr('rel') ?? ''}`,
        ))
    if (!pressAsset && !fullSize) return
    candidates.push({
      raw,
      alt: node.attr('title')?.trim() || node.find('img').attr('alt')?.trim() || node.text().trim() || title,
      priority: 2,
      // Only a press link may point elsewhere; a gallery photo counts on the page's own hosts.
      publisherDeclared: pressAsset,
    })
  })

  const seen = new Set<string>()
  return candidates
    .sort((a, b) => b.priority - a.priority)
    .flatMap(({ raw, alt, publisherDeclared, ...own }) => {
      const url = imageUrl(raw, source)
      // A store page serves its screenshots from the store CDN, which is publisher media in its own right.
      if (!url || seen.has(url) || (!publisherDeclared && !relatedHost(url, page) && !storeMediaSource(url))) return []
      seen.add(url)
      // A page-wide licence speaks for the site's own files, not for assets it embeds from elsewhere.
      const pageWide = !own.license && relatedHost(url, page)
      const license = own.license ?? (pageWide ? pageLicense : undefined)
      const imageLicenseUrl = own.license ? (linkedHttpsUrl(own.licenseUrl, source) ?? undefined) : undefined
      return [
        {
          url,
          alt: [title, alt].filter(Boolean).join(' — ') || undefined,
          credit: {
            author: site,
            authorUrl: source,
            source: 'Official media',
            sourceUrl: url,
            license,
            licenseUrl: imageLicenseUrl ?? (pageWide ? licenseUrl : undefined),
          },
          ...(productPage && title && { product: title }),
        },
      ]
    })
    .slice(0, 12)
}

export const youtubeThumbnailImage = (url: string, caption?: string): StockImage | null => {
  const id = youtubeVideoId(url)
  return id
    ? {
        url: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
        alt: caption,
        credit: { source: 'YouTube', sourceUrl: url },
      }
    : null
}

export const loadPressImages = async (sources: string[], limit = 4) =>
  (
    await Promise.all(
      [...new Set(sources)].slice(0, limit).map(async (source) => {
        try {
          const response = await fetchPublicUrl(source)
          if (!response.ok || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) return []
          const body = await readLimitedBody(response, 2_000_000)
          return parsePressImages(new TextDecoder().decode(body), source)
        } catch (error) {
          console.error('[images/official] page failed:', source, error)
          return []
        }
      }),
    )
  ).flat()

const rankPressImages = (images: StockImage[], query: string) => {
  const requested = terms(query).filter((word) => !ignored.has(word))
  return images
    .map((image) => {
      const actual = new Set(
        terms(
          `${image.alt ?? ''} ${image.credit.author ?? ''} ${image.credit.authorUrl ?? ''} ${image.credit.sourceUrl ?? ''}`,
        ),
      )
      const score = requested.filter((word) => actual.has(word)).length
      const numbersMatch = requested.filter((word) => /^\d+$/.test(word)).every((word) => actual.has(word))
      return { image, score: numbersMatch ? score : 0 }
    })
    .filter(({ score }) => requested.length === 0 || score >= 1)
    .sort((a, b) => b.score - a.score)
    .map(({ image }) => image)
}

export const pickPressImage = (images: StockImage[], query: string, accept: (image: StockImage) => boolean) =>
  rankPressImages(images, query).find(accept) ?? null

const cacheOfficialImage = async (image: StockImage): Promise<StockImage | null> => {
  try {
    let response = await fetchPublicUrl(image.url, 12_000)
    if (!response.ok && new URL(image.url).hostname === 'i.ytimg.com' && /\/maxresdefault\.jpg$/.test(image.url))
      response = await fetchPublicUrl(image.url.replace('/maxresdefault.jpg', '/sddefault.jpg'), 12_000)
    if (!response.ok || !rasterType.test(response.headers.get('content-type') ?? '')) return null
    const input = await readLimitedBody(response, 15_000_000)
    const optimized = await optimizeGeneratedImage(input)
    if (optimized.width < 640 || optimized.height < 320 || optimized.width / optimized.height < 1.15) return null
    const hash = createHash('sha256').update(image.url).digest('hex').slice(0, 20)
    const url = await putToCdn(
      `article-images/official-${hash}.${optimized.extension}`,
      optimized.data,
      optimized.contentType,
      undefined,
      { cacheControl: IMMUTABLE_IMAGE_CACHE_CONTROL },
    )
    return {
      ...image,
      url,
      width: optimized.width,
      height: optimized.height,
      plain: await hasPlainBackground(optimized.data),
    }
  } catch (error) {
    console.error('[images/official] asset failed:', image.url, error)
    return null
  }
}

/**
 * The publisher's own photos are described in its own language ("Dřevěný motýlek Buteo" for an English
 * "wooden bow tie" query), so words only order them; `accept` looks at each one.
 */
export const findOwnImage = async (
  images: StockImage[],
  query: string,
  accept: ImageAccept,
  cache = new Map<string, Promise<StockImage | null>>(),
  sceneFirst = false,
) => {
  // Product pages first, then page by page in turn, so a blog post's small pictures cannot use up the downloads.
  const byPage = (list: StockImage[]) => {
    const pages = new Map<string, StockImage[]>()
    for (const image of list) {
      const page = image.credit.authorUrl ?? ''
      pages.set(page, [...(pages.get(page) ?? []), image])
    }
    const turns = Math.max(0, ...[...pages.values()].map((page) => page.length))
    return Array.from({ length: turns }, (_, turn) => [...pages.values()].flatMap((page) => page[turn] ?? [])).flat()
  }
  // Words rank only within each group: a blog banner named `1-bow-tie.jpg` matched an English query and went
  // ahead of every product photo.
  const products = images.filter((image) => image.product)
  const rest = images.filter((image) => !image.product)
  // Pages take turns within the ranked matches too: the brand name in a query matches every own photo.
  const ordered = [
    ...new Set([
      ...byPage(rankPressImages(products, query)),
      ...byPage(products),
      ...byPage(rankPressImages(rest, query)),
      ...byPage(rest),
    ]),
  ]
  const load = (candidate: StockImage) => {
    let pending = cache.get(candidate.url)
    if (!pending) {
      pending = cacheOfficialImage(candidate)
      cache.set(candidate.url, pending)
    }
    return pending
  }
  if (!sceneFirst) {
    for (const candidate of ordered.slice(0, 12)) {
      const image = await load(candidate)
      if (image && (await accept(image))) return image
    }
    return null
  }
  // A gallery opens with packshots and keeps the product in use for its end, past any sequential budget:
  // all are loaded at once and the scenes looked at first.
  const loaded = (await Promise.all(ordered.slice(0, 24).map(load))).filter((image) => !!image)
  for (const image of [...loaded.filter((image) => !image.plain), ...loaded.filter((image) => image.plain)])
    if (await accept(image)) return image
  return null
}

/** Validate and cache only ranked candidates, avoiding a download storm for every image on a page. */
export const findPressImage = async (
  images: StockImage[],
  query: string,
  accept: (image: StockImage) => boolean,
  cache = new Map<string, Promise<StockImage | null>>(),
) => {
  for (const candidate of rankPressImages(images, query).slice(0, 8)) {
    let pending = cache.get(candidate.url)
    if (!pending) {
      pending = cacheOfficialImage(candidate)
      cache.set(candidate.url, pending)
    }
    const image = await pending
    if (image && accept(image)) return image
  }
  return null
}
