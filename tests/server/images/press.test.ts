import { describe, expect, it, beforeEach } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/storage'), 'putToCdn')
  await stubNitroImports(import('../../../server/utils/images/stores'), 'storeMediaSource')
  await stubNitroImports(import('../../../server/utils/images/publicFetch'), 'fetchPublicUrl', 'readLimitedBody')
  await stubNitroImports(
    import('../../../server/utils/images/optimize'),
    'optimizeGeneratedImage',
    'hasPlainBackground',
    'IMMUTABLE_IMAGE_CACHE_CONTROL',
  )
}

await stubImports()

const { createImageSelection } = await import('../../../server/utils/images/selection')
const { ccLicenseName, findOwnImage, parsePressImages, pickPressImage, youtubeThumbnailImage } =
  await import('../../../server/utils/images/press')

describe('official first-party media', () => {
  it('discovers structured and press-download assets without a publisher allowlist', () => {
    const images = parsePressImages(
      `<head>
        <meta property="og:site_name" content="Larian Studios">
        <meta property="og:title" content="Divinity revealed">
        <meta property="og:image" content="https://cdn.larian.com/divinity/hero.jpg">
        <meta property="og:image:alt" content="Divinity official key art">
        <script type="application/ld+json">{"image":"https://assets.example-cdn.com/divinity/battle.jpg"}</script>
      </head><body>
        <img class="press-gallery" data-download="https://media.example-cdn.com/divinity/characters.jpg" alt="Divinity characters">
        <a class="press-download" href="https://downloads.example-cdn.com/divinity/world.png">Download world screenshot</a>
        <img src="https://cdn.larian.com/divinity/logo.png">
        <img src="https://untrusted.test/unrelated.jpg" alt="unrelated embed">
      </body>`,
      'https://larian.com/news/divinity-revealed',
    )

    expect(images).toHaveLength(4)
    expect(images.every((image) => image.credit.author === 'Larian Studios')).toBe(true)
    expect(images.every((image) => image.credit.authorUrl === 'https://larian.com/news/divinity-revealed')).toBe(true)
    expect(images.map((image) => image.url)).not.toContain('https://untrusted.test/unrelated.jpg')

    const accept = createImageSelection()
    expect(pickPressImage(images, 'Larian Divinity hero', accept)?.url).toContain('/hero.jpg')
    expect(pickPressImage(images, 'Divinity battle', accept)?.url).toContain('/battle.jpg')
  })

  it("takes a shop gallery's full-size photos from its own host, never a foreign one", () => {
    const images = parsePressImages(
      `<head><meta property="og:image" content="https://www.shop.test/picture/w300/buteo.png"></head>
      <body>
        <a href="https://www.shop.test/picture/w960/buteo.jpg" class="colorbox-img"><img src="https://www.shop.test/picture/w550/buteo.jpg" alt="Dřevěný motýlek Buteo"></a>
        <a href="https://www.shop.test/picture/w960/lifestyle.jpg" rel="product-img" class="hidden"></a>
        <a href="https://photographer.test/wedding.jpg" class="lightbox"><img src="https://photographer.test/thumb.jpg"></a>
        <a href="https://www.shop.test/kontakt">Kontakt</a>
      </body>`,
      'https://www.shop.test/drevene-motylky/buteo',
    )

    const urls = images.map((image) => image.url)
    expect(urls).toContain('https://www.shop.test/picture/w960/buteo.jpg')
    expect(urls).toContain('https://www.shop.test/picture/w960/lifestyle.jpg')
    expect(urls.some((url) => url.includes('photographer.test'))).toBe(false)
    expect(images.find((image) => image.url.endsWith('w960/buteo.jpg'))?.alt).toContain('Dřevěný motýlek Buteo')
    expect(images.every((image) => image.product === undefined)).toBe(true)
  })

  it('names the product of a product page and skips menu icons', () => {
    const images = parsePressImages(
      `<head><meta property="og:type" content="product"><meta property="og:title" content="Dřevěný motýlek Nuptis"></head>
      <body>
        <img src="https://www.shop.test/theme/images/icons/cart.png">
        <img src="https://www.shop.test/theme/search.svg">
        <a href="https://www.shop.test/picture/w960/nuptis.jpg" class="colorbox-img"></a>
      </body>`,
      'https://www.shop.test/nuptis',
    )
    expect(images.map((image) => image.url)).toEqual(['https://www.shop.test/picture/w960/nuptis.jpg'])
    expect(images[0]?.product).toBe('Dřevěný motýlek Nuptis')
    const declared = parsePressImages(
      `<head><script type="application/ld+json">{"@graph":[{"@type":["Product"],"name":"Cubo"}]}</script>
      <title>x</title></head><body><h1>Cubo</h1><a href="https://www.shop.test/cubo.jpg"><img src="https://www.shop.test/cubo-s.jpg"></a></body>`,
      'https://www.shop.test/cubo',
    )
    expect(declared[0]?.product).toBe('Cubo')
  })

  it('looks at own photos page by page in turn, so one page cannot use up the downloads', async () => {
    const photo = (page: string, n: number) => ({
      url: `https://www.shop.test/${page}-${n}.jpg`,
      alt: 'Dřevěný motýlek',
      credit: { authorUrl: `https://www.shop.test/${page}`, sourceUrl: `https://www.shop.test/${page}-${n}.jpg` },
    })
    const images = [
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((n) => photo('blog', n)),
      photo('news', 1),
      { ...photo('buteo', 1), product: 'Dřevěný motýlek Buteo' },
    ]
    const seen: string[] = []
    const cache = new Map(images.map((image) => [image.url, Promise.resolve(image)]))
    const found = await findOwnImage(
      images,
      'wooden bow tie',
      async (image) => {
        seen.push(image.url)
        return image.url.includes('news')
      },
      cache,
    )
    expect(found?.url).toBe('https://www.shop.test/news-1.jpg')
    // The product page's photo first, then the pages in turn.
    expect(seen).toEqual([
      'https://www.shop.test/buteo-1.jpg',
      'https://www.shop.test/blog-1.jpg',
      'https://www.shop.test/news-1.jpg',
    ])
  })

  it('looks at product photos before a blog picture whose file name matches the query', async () => {
    const banner = {
      url: 'https://www.shop.test/picture/w690/1-bow-tie.jpg',
      alt: 'Funkčnost — Dřevěný motýlek',
      credit: { authorUrl: 'https://www.shop.test/blog/motylek' },
    }
    const product = {
      url: 'https://www.shop.test/picture/w960/nuptis.jpg',
      alt: 'Dřevěný motýlek Nuptis',
      credit: { authorUrl: 'https://www.shop.test/nuptis' },
      product: 'Dřevěný motýlek Nuptis',
    }
    const seen: string[] = []
    await findOwnImage(
      [banner, product],
      'wooden bow tie groom',
      async (image) => {
        seen.push(image.url)
        return false
      },
      new Map([banner, product].map((image) => [image.url, Promise.resolve(image)])),
    )
    expect(seen).toEqual([product.url, banner.url])
  })

  it('for a cover looks at the product in use before the packshots that open a gallery', async () => {
    const photo = (name: string, plain: boolean) => ({
      url: `https://www.shop.test/${name}.jpg`,
      credit: { authorUrl: 'https://www.shop.test/dolor' },
      product: 'Dřevěný motýlek Dolor',
      plain,
    })
    const gallery = [photo('front', true), photo('box', true), photo('groom', false), photo('field', false)]
    const order = async (sceneFirst: boolean) => {
      const seen: string[] = []
      await findOwnImage(
        gallery,
        'wooden bow tie',
        (image) => {
          seen.push(image.url.split('/').pop()!)
          return false
        },
        new Map(gallery.map((image) => [image.url, Promise.resolve(image)])),
        sceneFirst,
      )
      return seen
    }
    expect(await order(false)).toEqual(['front.jpg', 'box.jpg', 'groom.jpg', 'field.jpg'])
    expect(await order(true)).toEqual(['groom.jpg', 'field.jpg', 'front.jpg', 'box.jpg'])
  })

  it('takes screenshots a store page serves from its own CDN', () => {
    const images = parsePressImages(
      `<body>
        <img src="https://play-lh.googleusercontent.com/shot-1=w1052-h592" alt="Screenshot image">
        <img src="https://lh3.googleusercontent.com/private-photo=w1052" alt="Someone's photo">
      </body>`,
      'https://play.google.com/store/apps/details?id=com.example',
    )

    expect(images.map((image) => image.url)).toEqual(['https://play-lh.googleusercontent.com/shot-1=w1052-h592'])
  })

  it('credits a declared licence only to the images it covers', () => {
    const images = parsePressImages(
      `<head>
        <meta property="og:image" content="https://cdn.larian.com/divinity/hero.jpg">
        <script type="application/ld+json">{"@type":"ImageObject","contentUrl":"https://assets.example-cdn.com/divinity/map.jpg","license":"https://creativecommons.org/publicdomain/zero/1.0/"}</script>
      </head><body>
        <a rel="license" href="https://creativecommons.org/licenses/by/4.0/">Some rights reserved</a>
        <a class="press-download" href="https://agency.example.com/photo.jpg">Download photo</a>
      </body>`,
      'https://larian.com/news/divinity-revealed',
    )
    const licenseOf = (part: string) => images.find((image) => image.url.includes(part))?.credit.license

    expect(licenseOf('hero.jpg')).toBe('CC BY 4.0')
    expect(licenseOf('map.jpg')).toBe('CC0 1.0')
    // An asset the page only links to from another host does not inherit the page's licence.
    expect(licenseOf('agency.example.com')).toBeUndefined()
  })

  it.each([
    ['https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0'],
    ['https://creativecommons.org/licenses/by-nc/2.0/deed.cs', 'CC BY-NC 2.0'],
    ['https://creativecommons.org/publicdomain/zero/1.0/', 'CC0 1.0'],
    ['https://creativecommons.org/publicdomain/mark/1.0/', 'Public Domain Mark'],
    ['https://example.com/terms', undefined],
  ])('names %s', (href, name) => {
    expect(ccLicenseName(href)).toBe(name)
  })

  it('derives a thumbnail only from a valid YouTube video URL', () => {
    expect(youtubeThumbnailImage('https://www.youtube.com/watch?v=abcdefghijk', 'Official trailer')).toMatchObject({
      url: 'https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg',
      alt: 'Official trailer',
    })
    expect(youtubeThumbnailImage('https://youtube.com/channel/not-a-video')).toBeNull()
  })
})

beforeEach(stubImports)
