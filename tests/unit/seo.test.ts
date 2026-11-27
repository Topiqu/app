import {
  brandTitle,
  buildCanonicalOrigin,
  hiddenSiteRobots,
  isSearchTrusted,
  searchTrustBasis,
  withOrigin,
} from '../../shared/utils/seo'

describe('isSearchTrusted', () => {
  const now = new Date('2026-11-27T12:00:00Z')
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const free = { domain: 'jarda.topiqu.com', plan: 'BASIC', firstPaidAt: null, billingAccountId: null, trust: 'AUTO' }

  it('keeps a free subdomain blog out of search for 30 days, then until it has 3 live articles', () => {
    expect(isSearchTrusted({ ...free, createdAt: daysAgo(29), publishedArticles: 10 }, now)).toBe(false)
    expect(searchTrustBasis({ ...free, createdAt: daysAgo(30) }, now)).toBe('ARTICLES')
    expect(isSearchTrusted({ ...free, createdAt: daysAgo(30), publishedArticles: 2 }, now)).toBe(false)
    expect(isSearchTrusted({ ...free, createdAt: daysAgo(30), publishedArticles: 3 }, now)).toBe(true)
    expect(isSearchTrusted({ ...free, createdAt: null, publishedArticles: 3 }, now)).toBe(false)
  })

  it('does not count a trial: its Premium plan is no payment', () => {
    expect(isSearchTrusted({ ...free, plan: 'PREMIUM', createdAt: daysAgo(3) }, now)).toBe(false)
  })

  it('trusts a young blog that is paid for, by itself, an agency, a grant or a contract', () => {
    const young = { ...free, createdAt: daysAgo(1) }
    expect(isSearchTrusted({ ...young, plan: 'PRO', firstPaidAt: daysAgo(1) }, now)).toBe(true)
    expect(isSearchTrusted({ ...young, plan: 'PRO', billingAccountId: 'agency1' }, now)).toBe(true)
    expect(isSearchTrusted({ ...young, plan: 'PRO', billingPlan: 'PERMANENT' }, now)).toBe(true)
    expect(isSearchTrusted({ ...young, plan: 'CUSTOM' }, now)).toBe(true)
  })

  it('leaves a custom domain alone, since connecting one already took a payment', () => {
    expect(isSearchTrusted({ ...free, domain: 'blog.heatwise.cz', createdAt: daysAgo(1) }, now)).toBe(true)
  })

  it('lets an operator vouch for a blog or take any blog down', () => {
    expect(isSearchTrusted({ ...free, trust: 'TRUSTED', createdAt: daysAgo(1) }, now)).toBe(true)
    const paid = { ...free, plan: 'PREMIUM', firstPaidAt: daysAgo(90), createdAt: daysAgo(90), publishedArticles: 40 }
    expect(isSearchTrusted({ ...paid, trust: 'SUSPENDED' }, now)).toBe(false)
    expect(isSearchTrusted({ ...paid, domain: 'blog.heatwise.cz', trust: 'SUSPENDED' }, now)).toBe(false)
  })
})

describe('hiddenSiteRobots', () => {
  it('passes nothing from an untrusted blog and still follows from an external home', () => {
    expect(hiddenSiteRobots({ contentHome: 'TOPIQU', searchTrusted: false })).toBe('noindex, nofollow')
    expect(hiddenSiteRobots({ contentHome: 'EXTERNAL', searchTrusted: false })).toBe('noindex, nofollow')
    expect(hiddenSiteRobots({ contentHome: 'EXTERNAL', searchTrusted: true })).toBe('noindex, follow')
    expect(hiddenSiteRobots({ contentHome: 'TOPIQU', searchTrusted: true })).toBeNull()
    // An older payload without the verdict keeps today's behaviour.
    expect(hiddenSiteRobots({ contentHome: 'TOPIQU' })).toBeNull()
  })
})

describe('buildCanonicalOrigin', () => {
  it('forces https and strips www by default', () => {
    expect(buildCanonicalOrigin('http:', 'www.pixbo.topiqu.com')).toBe('https://pixbo.topiqu.com')
  })

  it('keeps the request protocol when asked (dev over http)', () => {
    expect(buildCanonicalOrigin('http:', 'localhost:3000', true)).toBe('http://localhost:3000')
  })

  it('tolerates a protocol without the trailing colon', () => {
    expect(buildCanonicalOrigin('http', 'localhost:3000', true)).toBe('http://localhost:3000')
  })

  it('only strips a leading www, not one inside the host', () => {
    expect(buildCanonicalOrigin('https:', 'wwwx.topiqu.com')).toBe('https://wwwx.topiqu.com')
  })
})

describe('withOrigin', () => {
  const origin = 'https://pixbo.topiqu.com'

  it('absolutises the relative hreflang hrefs emitted by useLocaleHead', () => {
    expect(withOrigin('/en/articles/foo', origin)).toBe('https://pixbo.topiqu.com/en/articles/foo')
    expect(withOrigin('/', origin)).toBe('https://pixbo.topiqu.com/')
  })

  it("moves the platform-based canonical and alternates onto the blog's origin", () => {
    expect(withOrigin('https://topiqu.com/cs', origin)).toBe('https://pixbo.topiqu.com/cs')
    expect(withOrigin('https://topiqu.com/en/tags/a%20b?page=2', origin)).toBe(
      'https://pixbo.topiqu.com/en/tags/a%20b?page=2',
    )
  })

  it('passes empty values through instead of resolving them to the origin', () => {
    expect(withOrigin('', origin)).toBe('')
  })

  it('falls back to the input when the origin is unusable', () => {
    expect(withOrigin('/en', '')).toBe('/en')
  })
})

describe('brandTitle', () => {
  it('joins the publication name and its tagline for og:title', () => {
    expect(brandTitle('Pixbo', 'Nezávislý deník o městě')).toBe('Pixbo — Nezávislý deník o městě')
  })

  it('leaves no dangling dash when the tenant never wrote a tagline', () => {
    expect(brandTitle('Pixbo', null)).toBe('Pixbo')
    expect(brandTitle('Pixbo', '')).toBe('Pixbo')
  })

  it('returns an empty string the caller can fall back from', () => {
    expect(brandTitle(null, null)).toBe('')
  })
})
