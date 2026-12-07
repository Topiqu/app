import { describe, expect, it } from 'vitest'

import { fitText } from '../../../shared/utils/articleOptimization'
import {
  allowedModulesFor,
  ARTICLE_FORMATS,
  ARTICLE_FORMAT_NAMES,
  applyFormat,
  autopilotModules,
  formatMenu,
  formatRules,
  FREE_WRITING_MODULES,
  isArticleFormat,
  isStructureVariantFor,
} from '../../../server/utils/ai/formats'

const full = {
  answer: 'a forty word answer that the format may or may not want to keep',
  keyTakeaways: ['Prices rose 12% in 2025'],
  faq: [{ question: 'How much?', answer: 'Twelve percent.' }],
  polls: [{ question: 'Which first?', options: ['A', 'B'] }],
  images: [{ type: 'photo', query: 'Prague', caption: 'Prague' }],
  videos: [{ url: 'https://youtu.be/dQw4w9WgXcQ', caption: 'Demo' }],
}

describe('format catalogue', () => {
  it('offers every format, variant and module choice to the picker', () => {
    const menu = formatMenu()

    for (const name of ARTICLE_FORMAT_NAMES) {
      expect(menu).toContain(`- ${name}:`)
      for (const variant of Object.keys(ARTICLE_FORMATS[name].variants)) expect(menu).toContain(variant)
    }
    expect(menu).toContain('Optional modules')
  })

  it('narrows formats and format-specific variants', () => {
    expect(isArticleFormat('guide')).toBe(true)
    expect(isArticleFormat('verdict')).toBe(false)
    expect(isStructureVariantFor('analysis', 'claim-audit')).toBe(true)
    expect(isStructureVariantFor('guide', 'claim-audit')).toBe(false)
  })
})

describe('formatRules', () => {
  it.each(ARTICLE_FORMAT_NAMES)('%s describes its selected variant and module budget', (name) => {
    const spec = ARTICLE_FORMATS[name]
    const variant = Object.keys(spec.variants)[0]!
    const rules = formatRules(name, variant, spec.defaultModules)

    expect(rules).toContain(`${spec.words[0]}-${spec.words[1]} words`)
    expect(rules).toContain(`Structure variant: ${variant}`)
    if (!spec.defaultModules.includes('table')) expect(rules).toContain('must NOT contain an HTML table')
    if (!spec.defaultModules.includes('images')) expect(rules).toContain('must NOT contain images in the body')
    if (!spec.defaultModules.includes('faq')) expect(rules).toContain('"faq": return an empty array')
    if (!spec.defaultModules.includes('answer')) expect(rules).toContain('"answer": return an empty string')
  })

  it.each([...ARTICLE_FORMAT_NAMES, undefined])('%s bans the closing verdict and contrast pair', (name) => {
    const rules = formatRules(name)

    expect(rules).toMatch(/Verdict|Verdikt/)
    expect(rules).toContain('not X, but Y')
  })

  it('forbids filler, artificial timeliness and a second summary in the body', () => {
    const rules = formatRules('news')

    expect(rules).toContain('for readers in [month/year]')
    expect(rules).toContain('available sources do not confirm')
    expect(rules).toContain('The body gets no second summary')
    expect(rules).toContain('If deleting a paragraph loses no information')
    expect(rules).toContain('Never reach it by repeating, generalising or generic advice')
    expect(rules).toContain('every question of the assignment answered in full')
    expect(rules).not.toContain('a shorter complete article is the correct result')
    expect(rules).toContain('never checkbox or emoji markers')
    expect(rules).toContain('Never split or paraphrase one fact to reach a count')
  })

  it('keeps a story a narrative instead of a fact sheet with a protagonist', () => {
    const rules = formatRules('story', null, ['table', 'youtube'])

    expect(rules).toContain('Never use a bulleted or numbered list in the body')
    expect(rules).toContain('Never attribute it inside the narrative')
    expect(rules).toContain('Never invent a plot device')
    expect(rules).toContain('in a story, a new action, obstacle, decision or consequence')
    expect(formatRules('analysis')).not.toContain('Story craft')
  })

  it('leaves the manual flow broad but makes optional blocks default to none', () => {
    const rules = formatRules()

    expect(rules).toContain('Tables, polls and videos are optional')
    expect(rules).not.toContain('must NOT contain')
  })

  it('requires body image slots when the images module is selected', () => {
    const rules = formatRules('news', null, ['images'])

    expect(rules).toContain('must contain 1-4 useful images in the body')
    expect(rules).not.toContain('must NOT contain images in the body')
  })
})

describe('applyFormat', () => {
  it('keeps only explicitly selected structured modules', () => {
    const opinion = applyFormat(full, 'opinion', [])

    expect(opinion.answer).toBe('')
    expect(opinion.keyTakeaways).toEqual([])
    expect(opinion.faq).toEqual([])
    expect(opinion.polls).toEqual([])
    expect(opinion.images).toEqual([])
    expect(opinion.videos).toEqual([])
  })

  it('keeps selected modules and removes allowed but unselected ones', () => {
    const guide = applyFormat(full, 'guide', ['faq', 'images', 'youtube'])

    expect(guide.answer).toBe('')
    expect(guide.keyTakeaways).toEqual([])
    expect(guide.faq).toEqual(full.faq)
    expect(guide.polls).toEqual([])
    expect(guide.images).toEqual(full.images)
    expect(guide.videos).toEqual(full.videos)
  })

  it('keeps an explicit selection outside what the picker would choose for the format', () => {
    const story = applyFormat(full, 'story', ['faq', 'youtube'])

    expect(story.faq).toEqual(full.faq)
    expect(story.videos).toEqual(full.videos)
    expect(story.images).toEqual([])
    expect(allowedModulesFor('story')).toEqual(['images', 'youtube'])
  })

  it('retains legacy defaults when modules were not specified', () => {
    const guide = applyFormat(full, 'guide')

    expect(guide.answer).toBe(full.answer)
    expect(guide.keyTakeaways).toEqual(full.keyTakeaways)
    expect(guide.faq).toEqual(full.faq)
    expect(guide.polls).toEqual([])
  })

  it('is a passthrough without a format', () => {
    expect(applyFormat(full, undefined)).toEqual(full)
  })

  it('takes the modules as the whole set when free writing passes no format', () => {
    const free = applyFormat(full, undefined, FREE_WRITING_MODULES)

    expect(free.answer).toBe(full.answer)
    expect(free.keyTakeaways).toEqual(full.keyTakeaways)
    expect(free.faq).toEqual(full.faq)
    expect(free.images).toEqual(full.images)
    expect(free.polls).toEqual([])
    expect(free.videos).toEqual([])
  })

  it('trims an overlong perex without splitting a word', () => {
    const perex =
      'Beim Stadtpendeln entscheiden Strecke, Kaufpreis und Regeln. Der Vergleich zeigt, wann E-Scooter oder Pedelec im Alltag besser passen und welche Kosten mitgedacht werden müssen.'
    const fitted = applyFormat({ ...full, perex }, 'comparison').perex
    expect(fitted.length).toBeLessThanOrEqual(160)
    expect(fitted).toMatch(/ Kosten…$/)
  })
})

describe('autopilotModules', () => {
  it('always illustrates the body and adds a video only when research can find one', () => {
    expect(autopilotModules('guide', ['answer', 'faq'], true)).toEqual(['answer', 'faq', 'images', 'youtube'])
    expect(autopilotModules('guide', ['answer', 'faq'], false)).toEqual(['answer', 'faq', 'images'])
  })

  it('adds media only where the format allows it and never duplicates a pick', () => {
    for (const format of ARTICLE_FORMAT_NAMES)
      expect(autopilotModules(format, [], true).every((module) => allowedModulesFor(format).includes(module))).toBe(
        true,
      )
    expect(autopilotModules('opinion', ['poll', 'images'], true)).toEqual(['poll', 'images', 'youtube'])
  })
})

describe('fitText', () => {
  it('keeps text within the limit untouched', () => {
    expect(fitText('A short perex.', 160)).toBe('A short perex.')
  })

  it('cuts at the last sentence end when it keeps most of the text', () => {
    expect(fitText('First sentence is long enough here. Second one runs on and on.', 50)).toBe(
      'First sentence is long enough here.',
    )
  })

  it('falls back to a word boundary with an ellipsis when no sentence ends late enough', () => {
    const fitted = fitText('One long sentence without any stop that keeps going well past the limit', 30)
    expect(fitted).toBe('One long sentence without any…')
    expect(fitted.length).toBeLessThanOrEqual(30)
  })
})
