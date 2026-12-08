// bun tests/eval/panelReport.ts <run>: what a run of the panel (panel.test.ts) produced, counted from its result
// files and set beside each site's own latest posts (tests/eval/.local/baselines). Run from the repository root.
import { join } from 'node:path'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

type Result = {
  id: string
  site: string
  kind: string
  tier: string
  language: string
  approved: boolean | null
  issues: { code: string; blocking?: boolean }[]
  checklist: { required: Record<string, boolean>; forbidden: string[]; deferrals: string[] }
  parts: {
    words: number
    cover: boolean
    images: number
    generatedImages: number
    videos: number
    tables: number
    siteLinks: number
    faq: number
  }
  costUsd: number
  seconds: number
  errors: string[]
  judged?: { wins: number; losses: number; ties: number }
}
type Post = { words: number; images: number; links: number; tables: number; videos: number; date: string | null }

const run = process.argv[2]
if (!run) throw new Error('Usage: bun tests/eval/panelReport.ts <run>')
const dir = join('tests', 'eval', '.results', 'panel', run)
const results = readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as Result)
const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0)
const share = (values: boolean[]) =>
  values.length ? `${Math.round((100 * values.filter(Boolean).length) / values.length)} %` : '-'
const pad = (value: unknown, width: number) => String(value).padEnd(width)

for (const tier of [...new Set(results.map((result) => result.tier))]) {
  const rows = results.filter((result) => result.tier === tier).sort((a, b) => a.id.localeCompare(b.id))
  console.log(`\n== ${tier} · ${rows.length} articles`)
  console.log(
    `${pad('case', 22)}${pad('ok', 6)}${pad('points', 8)}${pad('words', 7)}${pad('img', 7)}${pad('links', 7)}${pad('defer', 7)}${pad('usd', 7)}${pad('s', 5)}notes`,
  )
  for (const row of rows) {
    const points = Object.values(row.checklist.required)
    const notes = [
      ...row.issues.filter((issue) => issue.blocking).map((issue) => `!${issue.code}`),
      ...row.checklist.forbidden.map((pattern) => `forbidden:${pattern}`),
      ...row.errors.map((error) => `error:${error.slice(0, 50)}`),
    ]
    console.log(
      `${pad(row.id, 22)}${pad(row.approved ? 'yes' : 'HELD', 6)}${pad(points.length ? `${points.filter(Boolean).length}/${points.length}` : '-', 8)}${pad(row.parts.words, 7)}${pad(`${row.parts.images}${row.parts.cover ? '+c' : ''}`, 7)}${pad(row.parts.siteLinks, 7)}${pad(row.checklist.deferrals.length, 7)}${pad(row.costUsd.toFixed(2), 7)}${pad(row.seconds, 5)}${notes.join(' ')}`,
    )
  }
  const points = rows.flatMap((row) => Object.values(row.checklist.required))
  console.log(
    `approved ${share(rows.map((row) => !!row.approved))} · points ${share(points)} · forbidden ${rows.reduce((sum, row) => sum + row.checklist.forbidden.length, 0)} · deferrals/article ${mean(rows.map((row) => row.checklist.deferrals.length)).toFixed(1)} · cost/article $${mean(rows.map((row) => row.costUsd)).toFixed(2)} · total $${rows.reduce((sum, row) => sum + row.costUsd, 0).toFixed(2)} · seconds/article ${Math.round(mean(rows.map((row) => row.seconds)))}`,
  )

  console.log(`\n   beside their own latest posts (averages per article; theirs → ours)`)
  for (const site of [...new Set(rows.map((row) => row.site))]) {
    const file = join('tests', 'eval', '.local', 'baselines', `${site}.json`)
    const posts = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Post[]) : []
    const ours = rows.filter((row) => row.site === site)
    const newest =
      posts
        .map((post) => post.date ?? '')
        .sort()
        .at(-1) ?? '?'
    const pair = (theirs: number, mine: number) => `${theirs.toFixed(1)} → ${mine.toFixed(1)}`
    console.log(
      `   ${pad(site, 13)}their last post ${pad(newest, 11)} words ${pad(pair(mean(posts.map((post) => post.words)), mean(ours.map((row) => row.parts.words))), 18)} images ${pad(pair(mean(posts.map((post) => post.images)), mean(ours.map((row) => row.parts.images + Number(row.parts.cover)))), 13)} links ${pad(pair(mean(posts.map((post) => post.links)), mean(ours.map((row) => row.parts.siteLinks))), 13)} tables ${pair(mean(posts.map((post) => post.tables)), mean(ours.map((row) => row.parts.tables)))}`,
    )
  }
}
