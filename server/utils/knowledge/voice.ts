import type { Language } from '~~/generated/zenstack/models'

// A description of a tone carried "playful" into the article, never the publisher's words: a chilli maker that
// writes "osvědčený kombinace" and "majdy" got standard Czech with a joke. Its own pages show the hand.
const WRITING_PATH =
  /\/(?:blogs?|clanky|clanek|magazin|magazine|poradna|rady|tipy|navody|recepty|novinky|aktuality|articles?|news|ratgeber|journal|stories)(?=[-/.?#]|$)/i
const SAMPLES = 3
const SAMPLE_CHARACTERS = 650
const MIN_SAMPLE = 200
const SENTENCE_END = /[.!?…"“”»)]$/

/** A paragraph of running prose: not a heading, list item, table row, price line, label or cookie notice. */
const isProse = (line: string) =>
  line.length >= 80 &&
  !/^(?:#|[-*•]\s|\d+[.)]\s|\|)/.test(line) &&
  !/cookie|gdpr|newsletter/i.test(line) &&
  (line.match(/\d/g)?.length ?? 0) < line.length / 12

/** The first run of prose paragraphs, ending on a whole sentence; null when the page has too little of it. */
export const voicePassage = (text: string, max = SAMPLE_CHARACTERS) => {
  let passage = ''
  for (const line of text.split('\n').map((value) => value.trim())) {
    if (!line) continue
    if (!isProse(line)) {
      if (passage) break
      continue
    }
    passage = passage ? `${passage}\n${line}` : line
    if (passage.length >= max) break
  }
  passage = passage.slice(0, max).trim()
  if (!SENTENCE_END.test(passage)) {
    const end = Math.max(...['. ', '! ', '? ', '… ', '.\n', '!\n', '?\n'].map((mark) => passage.lastIndexOf(mark)))
    passage = passage.slice(0, end + 1).trim()
  }
  return passage.length >= MIN_SAMPLE ? passage : null
}

const pathOf = (url: string | null) => {
  try {
    return url ? new URL(url).pathname : ''
  } catch {
    return ''
  }
}

/**
 * Up to three passages of the publisher's own writing: its blog and advice pages, newest first, then excerpts of
 * articles it published on its own site. An about page is left out: a web studio often wrote it, not the owner.
 * The caller asks only for the site's own language.
 */
export const loadVoiceSamples = async (clientSiteId: string, language: Language): Promise<string[]> => {
  const [sources, publications] = await Promise.all([
    prisma.knowledgeSource.findMany({
      where: { clientSiteId, useInArticles: true, deletedAt: null, status: 'INDEXED', kind: 'URL' },
      select: { id: true, publicUrl: true, sourceUrl: true },
      orderBy: { createdAt: 'desc' },
      take: 300,
    }),
    prisma.externalPublication.findMany({
      where: { clientSiteId, language },
      select: { excerpt: true },
      orderBy: { fetchedAt: 'desc' },
      take: SAMPLES * 2,
    }),
  ])
  const writing = sources
    .filter((source) => WRITING_PATH.test(pathOf(source.sourceUrl ?? source.publicUrl)))
    .slice(0, SAMPLES * 2)
    .map((source) => source.id)
  const contents = writing.length
    ? await prisma.knowledgeSource.findMany({
        where: { clientSiteId, id: { in: writing } },
        select: { id: true, content: true },
      })
    : []
  const text = new Map(contents.map((entry) => [entry.id, entry.content]))
  const candidates = [
    ...writing.map((id) => text.get(id) ?? ''),
    ...publications.map((publication) => publication.excerpt),
  ]
  const samples: string[] = []
  for (const candidate of candidates) {
    const passage = voicePassage(candidate)
    if (passage && !samples.includes(passage)) samples.push(passage)
    if (samples.length === SAMPLES) break
  }
  return samples
}
