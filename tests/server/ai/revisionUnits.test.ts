import { describe, expect, it } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
await stubNitroImports(import('../../../server/utils/ai/editorialPolicy'), 'AUTHORIAL_REASONING', 'ILLUSTRATIVE_STORY')
await stubNitroImports(
  import('../../../server/utils/ai/researchEvidence'),
  'extractResearchUrls',
  'researchEvidence',
  'retrievedResearchSources',
)

const { applyRevisionEdits, freeWritingFindings, repetitionEdits, revisionUnits } =
  await import('../../../server/utils/ai/articleQuality')
const { applyModules, dropLongAnswer, missingModules } = await import('../../../server/utils/ai/articleModules')

const draft = {
  title: 'Sauces',
  perex: 'A gift guide.',
  content:
    '<h2>Mild</h2><p>BBQ is mild. It suits burgers.</p><p>Mustard is mild too.</p><h2>Hot</h2><p>Ketchup is hot. Serve it on the side.</p>',
}
const fields = { title: null, perex: null, answer: null, keyTakeaways: null, faq: null, videos: null, sources: null }
const edit = (find: string, replace: string, finding: number) => ({ find, replace, insertAfter: false, finding })

describe('units of a revision', () => {
  it('groups the edits of one finding, and findings that edit the same block', () => {
    const edits = {
      ...fields,
      edits: [
        edit('BBQ is mild.', 'BBQ barely bites.', 1),
        edit('Mustard is mild too.', 'Mustard is gentle.', 1),
        edit('It suits burgers.', 'Put it on burgers.', 2),
        edit('Ketchup is hot.', 'Ketchup bites.', 3),
        edit('Serve it on the side.', '', 0),
      ],
    }
    // Finding 2 shares the first paragraph with finding 1; the verification fix shares the last with finding 3.
    expect(revisionUnits(draft, edits).body).toEqual([1, 1, 1, 2, 2])
  })

  it('keeps the passages of a tone finding apart, so one can be undone without the others', () => {
    const edits = {
      ...fields,
      edits: [edit('Mustard is mild too.', 'Mustard? A kitten.', 1), edit('Ketchup is hot.', 'Ketchup bites back.', 1)],
    }
    expect(revisionUnits(draft, edits).body).toEqual([1, 1])
    expect(revisionUnits(draft, edits, new Set([1])).body).toEqual([1, 2])
    const kept = applyRevisionEdits(draft, edits, { skipUnits: new Set([2]), alone: new Set([1]) })
    expect(kept.ok && kept.draft.content).toBe(draft.content.replace('Mustard is mild too.', 'Mustard? A kitten.'))
  })

  it('applies the list again without the units the checker rejected', () => {
    const edits = {
      ...fields,
      title: 'Hot sauces',
      edits: [edit('Mustard is mild too.', 'Mustard has 3/5.', 1), edit('Ketchup is hot.', 'Ketchup bites.', 2)],
    }
    const all = applyRevisionEdits(draft, edits)
    expect(all.ok && all.changes.map(({ unit, finding, field }) => [unit, finding ?? field])).toEqual([
      [1, 1],
      [2, 2],
      [3, 'title'],
    ])
    expect(all.ok && all.changes[1]).toMatchObject({
      previous: 'Mild BBQ is mild. It suits burgers. Mustard has 3/5. Hot',
    })
    const kept = applyRevisionEdits(draft, edits, { skipUnits: new Set([1, 3]) })
    expect(kept.ok && kept.draft).toMatchObject({
      title: 'Sauces',
      content: draft.content.replace('Ketchup is hot.', 'Ketchup bites.'),
    })
    // Every unit undone is the reviewed draft, not a failed revision.
    expect(applyRevisionEdits(draft, edits, { skipUnits: new Set([1, 2, 3]) })).toMatchObject({ ok: true, draft })
  })
})

describe('repetition deleted by code', () => {
  const finding = (duplicates: string[]) => [
    { code: 'repetition' as const, note: 'The point repeats; keep the first.', blocking: false, duplicates },
  ]

  it('deletes a duplicate that ends its paragraph or is all of it', () => {
    const body = { ...draft, content: `${draft.content}<p>Enjoy. BBQ is mild.</p><p>Ketchup is hot.</p>` }
    const { edits, handled } = repetitionEdits(body, finding(['BBQ is mild.', 'Ketchup is hot.']))
    // "BBQ is mild." and "Ketchup is hot." each occur twice, so neither excerpt names one place.
    expect(edits).toEqual([])
    expect(handled.size).toBe(0)

    const tail = {
      ...draft,
      content: `${draft.content}<p>Enjoy. The mild one suits burgers.</p><p>Hot goes aside.</p>`,
    }
    const result = repetitionEdits(tail, finding(['The mild one suits burgers.', 'Hot goes aside.']))
    expect(result.edits).toEqual([
      { find: ' The mild one suits burgers.', replace: '', insertAfter: false, finding: 1 },
      { find: '<p>Hot goes aside.</p>', replace: '', insertAfter: false, finding: 1 },
    ])
    expect(result.handled.size).toBe(1)
    expect(applyRevisionEdits(tail, { ...fields, edits: result.edits })).toMatchObject({
      ok: true,
      draft: { content: `${draft.content}<p>Enjoy.</p>` },
    })
  })

  it('leaves to the reviser a sentence others follow, a list item and a section it would empty', () => {
    // "It suits burgers." follows in the same paragraph and may lean on the sentence before it.
    expect(repetitionEdits(draft, finding(['BBQ is mild.'])).edits).toEqual([])
    const list = { ...draft, content: `${draft.content}<ul><li>Mild first.</li><li>Then hot.</li></ul>` }
    expect(repetitionEdits(list, finding(['Then hot.'])).edits).toEqual([])
    // Deleting it would leave the heading "Hot" over a single sentence.
    expect(repetitionEdits(draft, finding(['Serve it on the side.'])).edits).toEqual([])
  })
})

describe('free writing', () => {
  it('revises facts, cuts and the voice, and leaves what adds content, restructures or rereads the assignment', () => {
    const issues = [
      { code: 'tone_mismatch' as const, note: 'Too formal for the samples.', blocking: false },
      { code: 'repetition' as const, note: 'The point repeats.', blocking: false },
      { code: 'unsupported_claim' as const, note: 'The 29 °C limit is not in the materials.', blocking: true },
      { code: 'tone_mismatch' as const, note: 'A run of the sample.', key: 'voiceCopied' as const, blocking: false },
      { code: 'hedging' as const, note: 'The fourth referral to the manufacturer; delete it.', blocking: false },
      { code: 'assignment_mismatch' as const, note: 'Another genre.', blocking: true },
      { code: 'missing_specifics' as const, note: 'Add the fine tiers from the brief.', blocking: true },
      {
        code: 'broken_structure' as const,
        note: 'Add the requested FAQ entries.',
        key: 'module.faq' as const,
        blocking: false,
      },
    ]
    const kept = freeWritingFindings({ approved: false, issues })

    expect(kept.issues).toEqual(issues.slice(0, 5))
    expect(kept.approved).toBe(false)
    // Only a fact holds a free article: the rest is revised or left.
    expect(freeWritingFindings({ approved: false, issues: [issues[0]!, ...issues.slice(4)] })).toEqual({
      approved: true,
      issues: [issues[0], issues[4]],
    })
  })
})

describe('fields written from the finished article', () => {
  it('asks for every free-writing part when there is no format', () => {
    expect(missingModules(draft, undefined, ['answer', 'takeaways', 'faq', 'images'])).toEqual({
      answer: true,
      keyTakeaways: true,
      faq: true,
    })
  })

  it('asks only for what the format selected and the draft lacks', () => {
    expect(missingModules(draft)).toBeNull()
    expect(missingModules({ ...draft, answer: 'BBQ.' }, 'guide', ['answer'])).toBeNull()
    expect(missingModules({ ...draft, answer: 'BBQ.' }, 'guide', ['answer', 'faq', 'takeaways'])).toEqual({
      answer: false,
      keyTakeaways: true,
      faq: true,
    })
    const complete = {
      ...draft,
      answer: 'BBQ.',
      keyTakeaways: ['a', 'b'],
      faq: [
        { question: 'q', answer: 'a' },
        { question: 'r', answer: 'b' },
      ],
    }
    expect(missingModules(complete, 'guide', ['answer', 'faq', 'takeaways'])).toBeNull()
  })

  it('has an answer past the column written again instead of cutting it or failing the generation', () => {
    const paragraph = 'Barbecue sauce suits ribs. '.repeat(30)
    expect(paragraph.length).toBeGreaterThan(600)
    const emptied = dropLongAnswer({ ...draft, answer: paragraph })
    expect(emptied.answer).toBe('')
    expect(missingModules(emptied, undefined, ['answer'])).toMatchObject({ answer: true })
    expect(dropLongAnswer({ ...draft, answer: 'Barbecue sauce suits ribs.' }).answer).toBe('Barbecue sauce suits ribs.')
    // A second paragraph from the module writer is no answer either.
    expect(applyModules(emptied, { answer: paragraph, keyTakeaways: null, faq: null }, '').answer).toBe('')
  })

  it('fills a missing field and drops one that carries a specific the article lacks', () => {
    const output = {
      answer: 'BBQ costs 199 Kč.',
      keyTakeaways: ['BBQ is mild.', 'Ketchup is hot.'],
      faq: [
        { question: 'Is BBQ mild?', answer: 'Yes, BBQ is mild.' },
        { question: 'Is ketchup hot?', answer: 'Ketchup is hot.' },
        { question: 'What does it cost?', answer: 'From 199 Kč.' },
      ],
    }
    const result = applyModules(draft, output, '')
    // The price is in neither the article nor its grounding, so what carries it is not published.
    expect(result).not.toHaveProperty('answer')
    expect(result.keyTakeaways).toEqual(output.keyTakeaways)
    expect(result.faq).toEqual(output.faq.slice(0, 2))
    // A field the writer delivered is never replaced, and nothing asked for is nothing changed.
    expect(applyModules({ ...draft, answer: 'Mild first.' }, { ...output, answer: 'BBQ is mild.' }, '').answer).toBe(
      'Mild first.',
    )
    expect(applyModules(draft, { answer: null, keyTakeaways: null, faq: null }, '')).toEqual(draft)
  })
})
