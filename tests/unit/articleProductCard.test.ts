// @vitest-environment nuxt

import { readFileSync } from 'node:fs'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'

import ProductCard from '../../app/components/Article/ProductCard.vue'

enableAutoUnmount(afterEach)

const product = {
  productId: 'p1',
  url: 'https://www.shop.test/dolor',
  name: 'Dřevěný motýlek Dolor, pánský',
  price: '1299',
  currency: 'CZK',
  availability: 'IN_STOCK' as const,
  imageUrl: null,
}

describe('ArticleProductCard', () => {
  it('names the shop, the product and its price, with one link covering the card', async () => {
    const card = await mountSuspended(ProductCard, { props: { product, articleId: 'article-1' } })
    expect(card.text()).toContain('shop.test')
    expect(card.text()).not.toContain('www.shop.test')
    expect(card.text()).toContain(product.name)
    expect(card.text()).toMatch(/1.?299/)
    const links = card.findAll('a')
    expect(links).toHaveLength(1)
    expect(links[0]!.attributes('href')).toBe(product.url)
    expect(links[0]!.classes()).toContain('after:inset-0')
    // `.article-content p` gives every paragraph a text block's margins.
    expect(card.find('p').exists()).toBe(false)
  })

  it('keeps the article link colour off embedded widgets', () => {
    // The rule outranks a utility class: a solid primary button showed primary text on a primary fill.
    const css = readFileSync('app/assets/styles/main.css', 'utf8')
    expect(css).toContain('.article-content a:not(:where(.not-prose *)) {')
    expect(css).not.toMatch(/\.article-content a \{/)
  })
})
