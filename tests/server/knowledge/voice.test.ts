import { describe, expect, it } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')

const { voicePassage } = await import('../../../server/utils/knowledge/voice')
const { editorialPolicy } = await import('../../../server/utils/ai/editorialPolicy')

const grill = [
  'Řekni mi, co griluješ... - My-Chilli',
  '',
  'Léto je čas grilování. Kus masa, uhlí, rošt, oheň, dým a vypálená mřížka na steaku. Člověk připravoval maso na ohni dávno předtím, než vynalezl kolo.',
  'Podělíme se s váma o naše osvědčený kombinace. A rozdělíme si to pěkně podle druhů vašeho oblíbenýho žvance, kterej na grilu trápíte… Ready? Tak jdeme na to!',
  '### Burgery',
  'Tatarku nebo kečup? No hlavně nezapomeňte na naše Cibulový chutney! Dodá masu příjemnou sladkost, takže pak už nemusíte shánět sladkou briošku.',
].join('\n')

describe('voice passages from the publisher’s own pages', () => {
  it('takes the first run of prose and stops at a heading', () => {
    const passage = voicePassage(grill)
    expect(passage).toMatch(/^Léto je čas grilování\./)
    expect(passage).toContain('osvědčený kombinace')
    // The heading ends the run, so the next section never joins it.
    expect(passage).not.toContain('Cibulový chutney')
  })

  it('ends on a whole sentence when the run is longer than the cap', () => {
    const passage = voicePassage(grill, 300)!
    expect(passage.length).toBeLessThanOrEqual(300)
    expect(passage).toMatch(/[.!?…]$/)
    expect(passage).toContain('osvědčený kombinace')
  })

  it('finds no voice in a catalogue, a price list or a short label', () => {
    const catalogue = [
      'Hořčičná omáčka s medem',
      '- Pálivost: 2/5',
      '- Objem: 185 ml',
      'Cena 169 Kč, 185 ml, skladem 24 ks, EAN 8594201234567, kód 1001, doprava od 79 Kč do 3 dnů.',
      'Používáme cookies, abychom vám zajistili co nejlepší zážitek z našich stránek a mohli je dále zlepšovat.',
    ].join('\n')
    expect(voicePassage(catalogue)).toBeNull()
    expect(voicePassage('')).toBeNull()
  })
})

describe('editorial policy with the publisher’s writing', () => {
  const samples = ['Podělíme se s váma o naše osvědčený kombinace. Ready? Tak jdeme na to!']

  it('quotes the samples as data and forbids taking facts from them', () => {
    const policy = editorialPolicy('guide', 'LOW', false, 'hravě', samples)
    expect(policy).toContain('<sample 1>\nPodělíme se s váma')
    expect(policy).toContain('Never take a fact, product, figure, claim, sentence or recognisable phrase')
    expect(policy).toContain('Requested tone of voice')
    // The samples come with the tone, before the prose contract that would otherwise flatten them.
    expect(policy.indexOf('<sample 1>')).toBeLessThan(policy.indexOf('Write directly, without stock AI phrasing'))
  })

  it('lets the samples replace the level’s register when no tone is described', () => {
    const policy = editorialPolicy('guide', 'LOW', false, null, samples)
    expect(policy).not.toContain('Use a measured voice')
    expect(policy).not.toContain('Requested tone of voice')
    expect(policy).toContain('<sample 1>')
  })

  it('stays as it was without samples', () => {
    expect(editorialPolicy('guide', 'LOW', false, 'hravě')).toBe(editorialPolicy('guide', 'LOW', false, 'hravě', []))
    expect(editorialPolicy('guide', 'LOW')).not.toContain('<sample')
  })
})
