import { describe, expect, it, beforeEach } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
  await stubNitroImports(
    import('../../../server/utils/ai/editorialPolicy'),
    'AUTHORIAL_REASONING',
    'ILLUSTRATIVE_STORY',
  )
  await stubNitroImports(
    import('../../../server/utils/ai/researchEvidence'),
    'extractResearchUrls',
    'researchEvidence',
    'retrievedResearchSources',
  )
}

await stubImports()

const {
  applyRevisionEdits,
  buildEditorialReviewPrompt,
  buildEditPrompt,
  buildRemovalPrompt,
  buildRevisionPrompt,
  editorialReviewSchema,
  hasNewSpecific,
  onlyRemoves,
  supportedSourceUrls,
  verdictLines,
} = await import('../../../server/utils/ai/articleQuality')

const draft = {
  title: 'Switch 2 zachová část knihovny',
  perex: 'Kompatibilita se liší titul od titulu.',
  content: '<h2>Kompatibilita</h2><p>Pro hráče v září 2026 je nutné vše individuálně ověřit.</p>',
  sources: ['https://www.nintendo.com/'],
}

/** The fields a finding fills only for some codes. */
const unused = { claim: 'other', assignmentExcerpt: '', duplicates: [], passages: [] }

describe('article copy desk', () => {
  it('receives the assignment, grounding and complete draft', () => {
    const prompt = buildEditorialReviewPrompt(draft, {
      prompt: 'Explain concrete compatibility exceptions.',
      researchBrief: 'Nintendo Labo VR cannot be played. https://www.nintendo.com/',
      format: 'news',
    })

    expect(prompt).toContain('Explain concrete compatibility exceptions.')
    expect(prompt).toContain('Nintendo Labo VR cannot be played.')
    expect(prompt).toContain('Pro hráče v září 2026')
  })

  it('turns review findings into direct revision instructions', () => {
    const review = editorialReviewSchema.parse({
      issues: [
        {
          code: 'stale_framing',
          note: 'Delete the artificial September 2026 framing.',
          excerpt: '',
          blocking: false,
          ...unused,
        },
      ],
    })
    const prompt = buildRevisionPrompt('Explain compatibility.', draft, { approved: true, ...review })

    expect(prompt).toContain('stale_framing')
    expect(prompt).toContain('Delete the artificial September 2026 framing.')
    expect(prompt).toContain('complete replacement object')
    expect(prompt).toContain('Limit factual repairs to the claims the findings actually identify')
  })

  it('rejects an approval that carries no actionable issue shape', () => {
    expect(
      editorialReviewSchema.safeParse({
        approved: false,
        issues: [{ code: 'vibes', note: 'This is bad.' }],
      }).success,
    ).toBe(false)
  })

  it('accepts an actionable assignment mismatch for revision', () => {
    const issue = {
      code: 'assignment_mismatch',
      note: 'The title replaces the requested argument with a civility lecture. Restore the assigned stance.',
      excerpt: '',
      blocking: true,
      ...unused,
    }
    const review = { approved: false, ...editorialReviewSchema.parse({ issues: [issue] }) }

    expect(buildRevisionPrompt('Write an aggressive political opinion.', draft, review)).toContain(
      `assignment_mismatch: ${issue.note}`,
    )
  })

  it('accepts a verbose review, whose caps the provider does not enforce', () => {
    const issue = {
      code: 'missing_specifics',
      note: 'Name the passage. '.repeat(30),
      excerpt: '',
      blocking: false,
      ...unused,
    }

    expect(editorialReviewSchema.safeParse({ issues: Array(8).fill(issue) }).success).toBe(true)
  })
})

describe('verification audit', () => {
  it('keeps every verdict, including those without a web URL, and drops the chatter', () => {
    const text = [
      'I checked the draft against live sources.',
      '- **SUPPORTED** — Pro costs 49 USD — first-party knowledge — 2026-09',
      '1. UNSUPPORTED MATERIAL — "Ciri returns" — no source confirms it',
      'CONTRADICTED — release in 2025 — delayed to 2027 — https://example.com/news',
      'NOT VERIFIED — minor detail',
      'Overall the draft needs two fixes.',
    ].join('\n')
    expect(verdictLines(text)?.split('\n')).toHaveLength(4)
    expect(verdictLines(text)).toContain('Pro costs 49 USD')
    expect(verdictLines('No verdicts here.')).toBeNull()
  })

  it('takes release sources only from confirmed verdicts with a retrieved URL', () => {
    const verdicts = [
      '- **SUPPORTED** — EU AI Act applies from August 2026 — https://eur-lex.europa.eu/eli/reg/2024/1689 — 2024-07',
      'SUPPORTED — Pro costs 49 USD — first-party knowledge — 2026-09',
      'CONTRADICTED — release in 2025 — delayed to 2027 — https://example.com/news',
      'UNSUPPORTED MATERIAL — "Ciri returns" — https://example.com/rumour',
      'SUPPORTED — same act — https://eur-lex.europa.eu/eli/reg/2024/1689.',
    ].join('\n')
    expect(supportedSourceUrls([verdicts])).toEqual(['https://eur-lex.europa.eu/eli/reg/2024/1689'])
    expect(supportedSourceUrls()).toEqual([])
  })
})

describe('revision edits', () => {
  const article = {
    title: 'Pokuty za stavbu bez povolení',
    perex: 'Co hrozí stavebníkovi.',
    content: '<h2>Pokuty</h2><p>Pokuta je až 2 mil. Kč.</p><p>Úřad   může nařídit odstranění.</p>',
    keyTakeaways: ['Pokuta až 2 mil. Kč', 'Hrozí odstranění'],
  }
  const none = { title: null, perex: null, answer: null, keyTakeaways: null, faq: null, videos: null, sources: null }

  it('applies replacements and insertions and reports only the changed text', () => {
    const result = applyRevisionEdits(article, {
      ...none,
      edits: [
        {
          find: '<p>Pokuta je až 2 mil. Kč.</p>',
          replace: '<p>Pokuta je až 2 mil. Kč, u firem až 4 mil. Kč.</p>',
          insertAfter: false,
        },
        { find: '<h2>Pokuty</h2>', replace: '<p>Výše závisí na typu stavby.</p>', insertAfter: true },
      ],
    })
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(result.draft.content).toBe(
      '<h2>Pokuty</h2><p>Výše závisí na typu stavby.</p><p>Pokuta je až 2 mil. Kč, u firem až 4 mil. Kč.</p><p>Úřad   může nařídit odstranění.</p>',
    )
    expect(result.changes.map((change) => change.after)).toEqual([
      '<p>Pokuta je až 2 mil. Kč, u firem až 4 mil. Kč.</p>',
      '<p>Výše závisí na typu stavby.</p>',
    ])
  })

  it('adds the verified video an edit returns along with its slot', () => {
    const video = { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', caption: 'Odstranění stavby' }
    const result = applyRevisionEdits(article, {
      ...none,
      edits: [{ find: '<h2>Pokuty</h2>', replace: '[[VIDEO1]]', insertAfter: true }],
      videos: [video, { url: 'https://youtu.be/abcdefghijk', caption: 'Druhé' }],
    })
    expect(result).toMatchObject({ ok: true, draft: { videos: [video] } })
    if (result.ok) expect(result.draft.content).toContain('<h2>Pokuty</h2>[[VIDEO1]]')
  })

  // The eval caught this shipping: an insertion after a paragraph close came back as loose text repeating its anchor.
  it('repairs an insertion that lands outside a block and repeats the sentence it follows', () => {
    const result = applyRevisionEdits(article, {
      ...none,
      edits: [
        {
          find: '<p>Pokuta je až 2 mil. Kč.</p>',
          replace: 'Pokuta je až 2 mil. Kč. U firem může být vyšší.',
          insertAfter: true,
        },
      ],
    })
    expect(result.ok && result.draft.content).toBe(
      '<h2>Pokuty</h2><p>Pokuta je až 2 mil. Kč.</p><p>U firem může být vyšší.</p><p>Úřad   může nařídit odstranění.</p>',
    )
  })

  it('tolerates whitespace differences in a quoted excerpt', () => {
    const result = applyRevisionEdits(article, {
      ...none,
      edits: [
        { find: 'Úřad může nařídit odstranění.', replace: 'Úřad může nařídit odstranění stavby.', insertAfter: false },
      ],
    })
    expect(result.ok && result.draft.content).toContain('odstranění stavby.')
  })

  it.each([
    ['missing', 'Pokuta je až 9 mil. Kč.'],
    ['ambiguous', '<p>'],
  ])('fails as a whole when its only excerpt is %s', (_label, find) => {
    const result = applyRevisionEdits(article, {
      ...none,
      title: 'Changed title that must not ship alone',
      edits: [{ find, replace: '', insertAfter: false }],
    })
    expect(result).toEqual({ ok: false, reason: 'excerpt_not_found' })
  })

  it('skips a missing or ambiguous excerpt and applies the rest', () => {
    const result = applyRevisionEdits(article, {
      ...none,
      edits: [
        { find: 'Pokuta je až 9 mil. Kč.', replace: '', insertAfter: false },
        { find: '<p>', replace: '', insertAfter: false },
        { find: 'Úřad může nařídit odstranění.', replace: 'Úřad nařídí odstranění.', insertAfter: false },
      ],
    })
    expect(result).toMatchObject({ ok: true, skipped: 2 })
    expect(result.ok && result.draft.content).toContain('<p>Pokuta je až 2 mil. Kč.</p><p>Úřad nařídí odstranění.</p>')
  })

  // An article was held for a claim the reviser had corrected: its FAQ copy was quoted as a body edit and dropped.
  it('edits an excerpt where it stands when the body lacks it', () => {
    const draft = {
      ...article,
      answer: 'Hrozí pokuta. Nejčastěji ji ukládá stavební úřad.',
      faq: [
        { question: 'Kdo pokutu ukládá?', answer: 'Spolehlivě to řekne jen úřad, který k vám přijede.' },
        { question: 'Hrozí odstranění?', answer: 'Ano.' },
      ],
    }
    const edit = (find: string, replace: string) => ({ find, replace, insertAfter: false })
    const result = applyRevisionEdits(draft, {
      ...none,
      edits: [
        edit('Spolehlivě to řekne jen úřad, který k vám přijede.', 'Řekne to <strong>stavební úřad</strong>.'),
        edit('Nejčastěji ji ukládá stavební úřad.', ''),
        edit('Ano.', ''),
        // A title cannot be edited away.
        edit('Pokuty za stavbu bez povolení', ''),
      ],
    })
    expect(result).toMatchObject({ ok: true, skipped: 1 })
    if (!result.ok) return
    expect(result.draft).toMatchObject({
      title: article.title,
      content: article.content,
      answer: 'Hrozí pokuta.',
      // The entry whose answer was deleted goes with it.
      faq: [{ question: 'Kdo pokutu ukládá?', answer: 'Řekne to stavební úřad.' }],
    })
    expect(result.changes.map((change) => change.field)).toEqual(['faq', 'answer', 'faq'])

    const added = applyRevisionEdits(
      draft,
      { ...none, edits: [edit('Nejčastěji ji ukládá stavební úřad.', 'Ukládá ji vždy úřad.')] },
      { removalOnly: true },
    )
    expect(added).toEqual({ ok: false, reason: 'not_a_removal' })
  })

  it('replaces whole fields and lists only when given', () => {
    const result = applyRevisionEdits(article, { ...none, edits: [], keyTakeaways: ['Pokuta až 2 mil. Kč'] })
    expect(result.ok && result.draft).toMatchObject({ title: article.title, keyTakeaways: ['Pokuta až 2 mil. Kč'] })
  })

  it('in removal-only mode accepts deletions and rejects any added word or tag', () => {
    const remove = (find: string, replace: string) =>
      applyRevisionEdits(article, { ...none, edits: [{ find, replace, insertAfter: false }] }, { removalOnly: true })
    expect(remove('<p>Pokuta je až 2 mil. Kč.</p>', '')).toMatchObject({ ok: true })
    expect(remove('Úřad   může nařídit odstranění.', 'Úřad může odstranění.')).toEqual({
      ok: false,
      reason: 'partial_sentence',
    })
    expect(remove('Pokuta je až 2 mil. Kč.', 'Pokuta je až 3 mil. Kč.')).toEqual({ ok: false, reason: 'not_a_removal' })
    expect(remove('Pokuta je až 2 mil. Kč.', 'Pokuta je <a href="https://x.test">až</a> 2 mil. Kč.')).toEqual({
      ok: false,
      reason: 'not_a_removal',
    })
    expect(
      applyRevisionEdits(article, { ...none, edits: [], perex: 'Co hrozí investorovi.' }, { removalOnly: true }),
    ).toEqual({ ok: false, reason: 'not_a_removal' })
  })

  it('tells the removal pass what the check of the revision left standing', () => {
    const share = { code: 'unsupported_claim' as const, note: 'Remove the share of cases.', blocking: true }
    const price = { code: 'invented_detail' as const, note: 'Remove the price.', blocking: true }
    const prompt = buildRemovalPrompt(
      article,
      [share, price],
      new Map([[share.note, 'The perex still says "usually".']]),
    )
    expect(prompt).toContain(
      '- unsupported_claim: Remove the share of cases.\n  Still standing after the revision: The perex still says "usually".\n- invented_detail: Remove the price.\n\nArticle:',
    )
  })

  it('in removal-only mode a sentence goes whole, never with words missing from inside it', () => {
    const woods = {
      ...article,
      content: '<p>Dolor a Corra doporučujeme. Kresba i odstín přírodního dřeva se mohou mírně lišit.</p><p>Konec.</p>',
      answer: 'Kresba i odstín se mohou lišit. Vyberte podle obleku.',
    }
    const remove = (edits: Array<{ find: string; replace: string }>, answer: string | null = null) =>
      applyRevisionEdits(
        woods,
        { ...none, answer, edits: edits.map((edit) => ({ ...edit, insertAfter: false })) },
        { removalOnly: true },
      )
    // The model quoted only the words to drop, or the sentence with them gone: both leave "Odstín … se mohou".
    expect(remove([{ find: 'Kresba i o', replace: 'O' }])).toEqual({ ok: false, reason: 'partial_sentence' })
    expect(
      remove([
        {
          find: 'Kresba i odstín přírodního dřeva se mohou mírně lišit.',
          replace: 'Odstín přírodního dřeva se mohou mírně lišit.',
        },
      ]),
    ).toEqual({ ok: false, reason: 'partial_sentence' })
    const whole = remove([{ find: ' Kresba i odstín přírodního dřeva se mohou mírně lišit.', replace: '' }])
    expect(whole.ok && whole.draft.content).toBe('<p>Dolor a Corra doporučujeme.</p><p>Konec.</p>')
    expect(remove([], 'Odstín se mohou lišit. Vyberte podle obleku.')).toEqual({
      ok: false,
      reason: 'partial_sentence',
    })
    expect(remove([], 'Vyberte podle obleku.')).toMatchObject({ ok: true })
  })
  it('appends the citations an edit needs, but never from a removal', () => {
    const cited = { ...article, sources: ['https://a.test/1'] }
    const sources = ['https://a.test/1', 'https://b.test/2']
    const added = applyRevisionEdits(cited, { ...none, edits: [], sources })
    expect(added.ok && added.draft.sources).toEqual(sources)
    const removed = applyRevisionEdits(cited, { ...none, edits: [], sources }, { removalOnly: true })
    expect(removed.ok && removed.draft.sources).toEqual(['https://a.test/1'])
  })

  it('lets an invented detail block only for a number, a quotation or a name the grounding lacks', () => {
    const grounding =
      'Dolor a Corra jsou ze zebrana s výraznou kresbou. Odstín přírodního dřeva se může mírně lišit. ' +
      'Pracujeme s přírodními materiály, každý kousek je originál. Cena 1 299 Kč.'
    // Both blocked an article on 24 November 2026 although every word is in the grounding.
    expect(
      hasNewSpecific('Kresba i odstín přírodního dřeva se mohou mezi jednotlivými kusy mírně lišit.', grounding),
    ).toBe(false)
    expect(hasNewSpecific('Pracujeme s přírodními materiály, a tak je každý kousek originál.', grounding)).toBe(false)
    // A declined grounded name is still that name.
    expect(hasNewSpecific('Svědkovi vezměte Corru ze zebrana.', grounding)).toBe(false)
    expect(hasNewSpecific('Dolor vážíme na 45 gramů.', grounding)).toBe(true)
    expect(hasNewSpecific('Motýlek navrhl designér Novák.', grounding)).toBe(true)
    expect(hasNewSpecific('Zákazníci říkají „nejlepší dárek“.', grounding)).toBe(true)
  })

  it('counts repeated words, so a removal cannot duplicate one', () => {
    expect(onlyRemoves('až 2 mil. Kč', '2 2 mil.')).toBe(false)
    expect(onlyRemoves('až 2 mil. Kč', 'až mil.')).toBe(true)
  })

  it('asks for edits rather than a rewrite while sharing the correction rules', () => {
    const prompt = buildEditPrompt('Explain fines.', article, { approved: false, issues: [] })
    expect(prompt).toContain('Return edits, not a new article')
    expect(prompt).toContain('Limit factual repairs to the claims the findings actually identify')
    expect(prompt).not.toContain('complete replacement object')
  })
})

beforeEach(stubImports)
