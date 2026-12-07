// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  readVoiceProfile,
  voiceDirection,
  voiceExamples,
  voiceFindings,
  type VoiceProfile,
  voiceSamplesFor,
} from '../../shared/utils/voiceProfile'

const sample = (text: string, source = 'Blog') => ({ text: text.padEnd(80, ' .'), source })
const profile: VoiceProfile = {
  samples: [
    sample('Vymyslíme si omajdu, uvaříme jí jednu várku a recepturu rituálně spálíme, abychom ji už nikdy neuvařili.'),
    sample('I etiketu jsme poladili tak, že si Small Batch s našima řadovkama nespleteš.'),
  ],
  address: 'INFORMAL',
  register: 'COLLOQUIAL',
  speaker: 'WE',
  ownWords: ['omajda'],
  edited: false,
}

describe('voice profile', () => {
  it('counts as a profile only with a passage to imitate', () => {
    expect(readVoiceProfile(profile)).toEqual(profile)
    expect(readVoiceProfile({ ...profile, samples: [] })).toBeNull()
    expect(readVoiceProfile(null)).toBeNull()
    expect(readVoiceProfile({ samples: [{ text: 'krátké', source: '' }] })).toBeNull()
  })

  it('tells the writer to follow the manner and keep the material and the coinages to their owner', () => {
    const direction = voiceDirection(profile, 'téma')
    expect(direction).toContain(JSON.stringify(profile.samples[0]!.text))
    expect(direction).toContain('tykání')
    expect(direction).toContain('non-standard endings and word forms are their style, not mistakes')
    expect(direction).toContain('Never reuse their sentences, jokes, comparisons or subject matter')
    expect(direction).toContain('("omajda") belong to the brand')
    expect(direction).toContain('at most 2 times each')
    expect(direction).toContain('the samples are how the publisher really writes')
    expect(direction).toContain('never lift it into standard or formal language')
    expect(direction).toContain('so is one that parrots them')
  })

  it('shows each article a different three of many passages', () => {
    const many = { ...profile, samples: Array.from({ length: 6 }, (_, index) => sample(`Ukázka číslo ${index}`)) }
    const first = voiceSamplesFor(many, 'jak vybrat omáčku')
    expect(first).toHaveLength(3)
    expect(voiceSamplesFor(many, 'jak vybrat omáčku')).toEqual(first)
    const seen = new Set(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].flatMap((seed) => voiceSamplesFor(many, seed).map((item) => item.text)),
    )
    expect(seen.size).toBeGreaterThan(3)
    expect(voiceSamplesFor(profile, 'x')).toEqual(profile.samples)
  })
})

describe('free writing', () => {
  it('shows every passage and what it shows, with only the rule against copying', () => {
    const many = {
      ...profile,
      samples: Array.from({ length: 5 }, (_, index) => sample(`Pasáž číslo ${index + 1} z našeho blogu.`)),
    }
    const block = voiceExamples(many)
    for (const passage of many.samples) expect(block).toContain(JSON.stringify(passage.text))
    expect(block).toContain('informally')
    expect(block).toContain('Never reuse their sentences')
    expect(block).not.toContain('During review')
  })
})

describe('imitation the code can see', () => {
  it('finds a run of words lifted from a sample and names the sentence that carries it', () => {
    const article =
      '<p>Táta má rád ostré.</p><p>Uvaříme jí jednu várku a recepturu rituálně spálíme, říká se u nás.</p>'
    expect(voiceFindings(article, profile)).toEqual([
      {
        key: 'voiceCopied',
        params: { phrase: 'uvaříme jí jednu várku a recepturu' },
        passages: ['Uvaříme jí jednu várku a recepturu rituálně spálíme, říká se u nás.'],
      },
    ])
  })

  it('counts a coinage in its inflected forms and leaves the first two uses alone', () => {
    const article =
      '<p>První omajda je jemná.</p><p>Druhou omajdu dejte ke grilu.</p><p>Třetí omajdy se bojí každý.</p><p>Bez ní to nejde.</p>'
    expect(voiceFindings(article, profile)).toEqual([
      { key: 'voiceOveruse', params: { word: 'omajda', count: '3' }, passages: ['Třetí omajdy se bojí každý.'] },
    ])
  })

  it('says nothing about an article that shares only ordinary phrases and uses the coinage sparingly', () => {
    const article = '<p>Tahle omajda je naše nejoblíbenější.</p><p>K masu se hodí hořčičná omáčka s medem.</p>'
    expect(voiceFindings(article, profile)).toEqual([])
  })
})
