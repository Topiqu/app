// Compares two prose eval runs with PROSE_LINEUPS, e.g. HEAD in a worktree against the working tree:
// bun tests/eval/proseCompare.ts <control.json> <treatment.json>
// Free: code metrics for every final article, and both finals of each case and repeat side by side in a
// Markdown file for a person to read. Readability is judged by reading, not by these numbers.
import { readFileSync, writeFileSync } from 'node:fs'

import { prosePhrases } from './prosePhrases'

const [controlPath, treatmentPath] = process.argv.slice(2)
if (!controlPath || !treatmentPath) throw new Error('Pass the control and the treatment result JSON')

type Article = {
  title: string
  perex: string
  answer?: string
  content: string
  keyTakeaways?: string[]
  faq?: Array<{ question: string; answer: string }>
  videos?: Array<{ url: string; caption: string }>
}
type Issue = { code: string; note: string; blocking?: boolean }
type Row = {
  stage?: string
  case?: string
  repeat?: number
  final?: Article
  review?: { approved: boolean; issues: Issue[] }
  recheck?: { introduced: Issue[] }
}
type Run = { spentUsd: number; results: Row[] }

const load = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Run

const text = (html: string) =>
  html
    .replace(/<table[\s\S]*?<\/table>/gi, ' ')
    .replace(/<\/(p|li|h[1-6]|figcaption)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&amp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()
// Czech inflects word endings, so the first five letters stand in for a stem.
const stems = (value: string) =>
  new Set((value.toLowerCase().match(/\p{L}{5,}/gu) ?? []).map((word) => word.slice(0, 5)))
const containment = (inner: Set<string>, outer: Set<string>) =>
  inner.size ? [...inner].filter((stem) => outer.has(stem)).length / inner.size : 0
const dice = (a: Set<string>, b: Set<string>) =>
  a.size + b.size ? (2 * [...a].filter((stem) => b.has(stem)).length) / (a.size + b.size) : 0
const sentencesOf = (value: string) =>
  value
    .split(/\n|(?<=[.!?…])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.split(/\s+/).length >= 4)
const firstParagraph = (html: string) => text(html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? '')
const captionOf = (article: Article) =>
  article.videos?.[0]?.caption ?? article.content.match(/<figcaption>([^<]*)<\/figcaption>\s*<\/figure>/i)?.[1] ?? null

// Talk about the data instead of the topic: the defect the samples of 4 December 2026 showed.
const META =
  /(?:údaj\p{L}* (?:v tabulce|pro |platí|patří|neurčuje|neber)|podklad\p{L}* (?:uvád|neuvád|nedoklád)|podle (?:podkladů|zdrojů|srovnání)|v tabulce|tabulka (?:uvádí|ukazuje)|zdroj\p{L}* (?:uvád|neuvád|nepotvrz)|nelze ověřit|dostupné zdroje)/giu
// Sending the reader elsewhere for the step: the first samples said "podle návodu" fifteen times.
const DEFERRAL =
  /(?:podle (?:návodu|pokynů|doporučení) |v návodu|do návodu|návod\p{L}* (?:k|ke|na|výrobce|motoru|stroje) |svěřte|obraťte se na|poraďte se)/giu

const metrics = (caseId: string, article: Article, review?: Row['review']) => {
  const body = text(article.content)
  const sentences = sentencesOf(body)
  const lengths = sentences.map((sentence) => sentence.split(/\s+/).length)
  const sets = sentences.map(stems)
  let repeated = 0
  for (let i = 0; i < sets.length; i++)
    for (let j = i + 1; j < sets.length; j++)
      if (sets[i]!.size >= 6 && sets[j]!.size >= 6 && dice(sets[i]!, sets[j]!) >= 0.6) repeated++
  const answer = stems(article.answer ?? '')
  const caption = captionOf(article)
  return {
    words: body.split(/\s+/).filter(Boolean).length,
    answerEcho: article.answer ? Number(containment(stems(firstParagraph(article.content)), answer).toFixed(2)) : null,
    perexEcho: article.answer ? Number(containment(stems(article.perex), answer).toFixed(2)) : null,
    repeatedSentencePairs: repeated,
    metaText: (body.match(META) ?? []).length,
    deferrals: (body.match(DEFERRAL) ?? []).length,
    capitalVy: (body.match(/(?<=[\p{Ll},] )V(?:y|ás|ám|ámi|aš\p{L}*|áš)(?!\p{L})/gu) ?? []).length,
    stockPhrases: prosePhrases(article.content).length,
    avgSentenceWords: lengths.length ? Number((lengths.reduce((a, b) => a + b, 0) / lengths.length).toFixed(1)) : 0,
    longSentenceShare: lengths.length ? Number((lengths.filter((n) => n > 25).length / lengths.length).toFixed(2)) : 0,
    videoCaption: caption,
    genericCaption: caption === null ? null : /^(?:video|záznam)\b/i.test(caption) && caption.split(/\s+/).length <= 6,
    profileFact: caseId === 'mower-fuel' ? /kolář|výdejn/i.test(`${article.content} ${article.answer ?? ''}`) : null,
    held: review ? !review.approved : null,
    heldFor: review?.issues.filter((issue) => issue.blocking).map((issue) => issue.code) ?? [],
  }
}

const finals = (run: Run) => {
  const byKey = new Map<string, { caseId: string; article: Article; review?: Row['review'] }>()
  for (const row of run.results)
    if (row.final && row.case !== undefined && row.repeat !== undefined)
      byKey.set(`${row.case}/${row.repeat}`, { caseId: row.case, article: row.final, review: row.review })
  return byKey
}
// Recheck rows carry the stage `<case>/<lineup>/<repeat>/review`.
const revisionInventions = (run: Run, key: string) => {
  const [caseId, repeat] = key.split('/')
  return run.results
    .filter((row) => row.recheck && row.stage?.startsWith(`${caseId}/`) && row.stage.endsWith(`/${repeat}/review`))
    .reduce((sum, row) => sum + (row.recheck?.introduced.length ?? 0), 0)
}

const control = load(controlPath)
const treatment = load(treatmentPath)
const a = finals(control)
const b = finals(treatment)
const keys = [...a.keys()].filter((key) => b.has(key)).sort()

const rows = keys.map((key) => {
  const left = a.get(key)!
  const right = b.get(key)!
  return {
    key,
    control: {
      ...metrics(left.caseId, left.article, left.review),
      inventedAfterRevision: revisionInventions(control, key),
    },
    treatment: {
      ...metrics(right.caseId, right.article, right.review),
      inventedAfterRevision: revisionInventions(treatment, key),
    },
  }
})

const mean = (values: Array<number | null | boolean>) => {
  const numbers = values.filter((value) => value !== null).map(Number)
  return numbers.length ? Number((numbers.reduce((x, y) => x + y, 0) / numbers.length).toFixed(2)) : null
}
const fields = [
  'answerEcho',
  'perexEcho',
  'repeatedSentencePairs',
  'metaText',
  'deferrals',
  'capitalVy',
  'stockPhrases',
  'avgSentenceWords',
  'longSentenceShare',
  'genericCaption',
  'profileFact',
  'held',
  'inventedAfterRevision',
  'words',
] as const
const summary = (side: 'control' | 'treatment') =>
  Object.fromEntries(fields.map((field) => [field, mean(rows.map((row) => row[side][field]))]))
const report = {
  pairs: rows.length,
  spentUsd: { control: control.spentUsd, treatment: treatment.spentUsd },
  control: summary('control'),
  treatment: summary('treatment'),
}

const render = (article: Article) =>
  [
    `**${article.title}**`,
    `_Perex:_ ${article.perex}`,
    article.answer ? `_Odpověď:_ ${article.answer}` : '',
    text(article.content.replace(/<table[\s\S]*?<\/table>/gi, '[TABULKA]')),
    captionOf(article) ? `_Video:_ ${captionOf(article)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
const markdown = keys
  .map((key) =>
    [`# ${key}`, '## Kontrola (HEAD)', render(a.get(key)!.article), '## Oprava', render(b.get(key)!.article)].join(
      '\n\n',
    ),
  )
  .join('\n\n---\n\n')

writeFileSync(treatmentPath.replace(/\.json$/, '.compare.json'), JSON.stringify({ report, rows }, null, 2))
writeFileSync(treatmentPath.replace(/\.json$/, '.compare.md'), markdown)
console.info(JSON.stringify(report, null, 2))
