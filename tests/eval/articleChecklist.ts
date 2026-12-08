// What a reader checks first in a finished article, counted in code, so two versions are compared by what they
// contain and not by an impression. Czech patterns: the cases are Czech blogs. Counts are leads to read, not verdicts.
import { hedges } from './hedging'

export type ChecklistSpec = {
  /** What the assignment asks for: a label and the pattern that shows the article answers it. */
  required?: Record<string, string>
  /** Patterns the article must not contain. */
  forbidden?: string[]
  /** The publisher's pages and products the article may link. */
  links?: { url: string; title: string }[]
}
export type ChecklistArticle = {
  title: string
  perex?: string | null
  answer?: string | null
  content: string
  faq?: { question: string; answer: string }[] | null
}

const text = (html: string) =>
  html
    .replace(/<figure[\s\S]*?<\/figure>/gi, ' ')
    .replace(/<\/(p|li|h[1-6]|td|th)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&amp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()
const sentencesOf = (value: string) =>
  value
    .split(/\n|(?<=[.!?…])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
// Czech inflects word endings, so the first five letters stand in for a stem.
const stems = (value: string) =>
  new Set((value.toLowerCase().match(/\p{L}{5,}/gu) ?? []).map((word) => word.slice(0, 5)))
const dice = (a: Set<string>, b: Set<string>) =>
  a.size + b.size ? (2 * [...a].filter((stem) => b.has(stem)).length) / (a.size + b.size) : 0

// Sending the reader elsewhere for the step.
const DEFERRALS: Record<string, RegExp> = {
  cs: /(?:výrobc|návod|pokyn)\p{L}*|řiďte se|poraďte se|technick\p{L}+ list/iu,
  sk: /(?:výrobc|návod|pokyn)\p{L}*|riaďte sa|poraďte sa|technick\p{L}+ list/iu,
  en: /\bmanufacturer|\bconsult\b|refer to the|seek (?:professional|expert)|check with (?:your|a|the)\b/iu,
  de: /Hersteller|Anleitung|wende(?:n Sie sich| dich) an|lass(?:en Sie sich| dich) beraten|Fachmann|Fachfrau/iu,
}
const FORMAL_YOU = /(?<=[\p{L}\d,;] )(vy|vás|vám|vámi|váš|vaš(?:e|eho|emu|ím|em|i|í|ich|im|imi))(?![\p{L}\p{M}])/giu

/** `language` picks the deferral patterns; the pronoun counts are Czech's and mean nothing elsewhere. */
export const checklist = (article: ChecklistArticle, spec: ChecklistSpec = {}, language = 'cs') => {
  const body = text(article.content)
  const answers = (article.faq ?? []).map((entry) => entry.answer).join('\n')
  const whole = [article.title, article.perex ?? '', article.answer ?? '', body, answers].join('\n')
  const sentences = sentencesOf(body)
  const sets = sentences.filter((sentence) => sentence.split(/\s+/).length >= 4).map(stems)
  let repeatedPairs = 0
  for (let i = 0; i < sets.length; i++)
    for (let j = i + 1; j < sets.length; j++)
      if (sets[i]!.size >= 6 && sets[j]!.size >= 6 && dice(sets[i]!, sets[j]!) >= 0.6) repeatedPairs++
  const you = [...whole.matchAll(FORMAL_YOU)].map((match) => match[1]!)

  // A page counts as mentioned when the longest word only its title has appears in the article.
  const titles = (spec.links ?? []).map((link) => link.title.toLowerCase().match(/\p{L}{5,}/gu) ?? [])
  const wholeLower = whole.toLowerCase()
  const mentionedUnlinked = (spec.links ?? []).flatMap((link, index) => {
    const others = new Set(titles.flatMap((words, other) => (other === index ? [] : words)))
    const own = titles[index]!.filter((word) => !others.has(word)).sort((a, b) => b.length - a.length)[0]
    const linked = article.content.includes(link.url.replace(/\/$/, ''))
    return own && !linked && wholeLower.includes(own.slice(0, Math.max(4, own.length - 2))) ? [link.title] : []
  })

  return {
    words: body.split(/\s+/).filter(Boolean).length,
    answerWords: (article.answer ?? '').split(/\s+/).filter(Boolean).length,
    faq: article.faq?.length ?? 0,
    required: Object.fromEntries(
      Object.entries(spec.required ?? {}).map(([label, pattern]) => [label, new RegExp(pattern, 'iu').test(whole)]),
    ),
    forbidden: (spec.forbidden ?? []).filter((pattern) => new RegExp(pattern, 'iu').test(whole)),
    deferrals: sentences.filter((sentence) => (DEFERRALS[language] ?? DEFERRALS.cs!).test(sentence)),
    hedges: hedges(article.content),
    repeatedPairs,
    capitalYou: you.filter((word) => word[0] !== word[0]!.toLowerCase()).length,
    lowerYou: you.filter((word) => word[0] === word[0]!.toLowerCase()).length,
    links: [...article.content.matchAll(/<a [^>]*href="([^"]+)"/g)]
      .map((match) => match[1]!)
      .filter((url) => (spec.links ?? []).some((link) => url.startsWith(link.url.replace(/\/$/, '')))),
    mentionedUnlinked,
  }
}

export const checklistLines = (list: ReturnType<typeof checklist>) => [
  `slov ${list.words} · odpověď ${list.answerWords} slov · FAQ ${list.faq}`,
  ...Object.entries(list.required).map(([label, found]) => `${found ? 'ANO' : 'NE '} ${label}`),
  `zakázané: ${list.forbidden.length ? list.forbidden.join(', ') : 'žádné'}`,
  `odkazy na výrobce a návody: ${list.deferrals.length}`,
  ...list.deferrals.map((sentence) => `   · ${sentence}`),
  `věty o podkladech místo o tématu: ${list.hedges.length}`,
  `dvojice vět říkajících totéž: ${list.repeatedPairs}`,
  `zájmena uprostřed věty: velké ${list.capitalYou}, malé ${list.lowerYou}`,
  `odkazy na web vydavatele: ${list.links.length}${list.mentionedUnlinked.length ? ` · zmíněno bez odkazu (odhad): ${list.mentionedUnlinked.join('; ')}` : ''}`,
]
