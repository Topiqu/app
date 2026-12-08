import { z } from 'zod'

import { hasNewSpecific } from './articleQuality'
import { selectedModulesFor, type ArticleFormat, type ArticleModule } from './formats'

/**
 * The extraction fields the writer left out, written from the finished article: a missing answer, takeaways
 * or FAQ used to hold the article, though each only restates what the body already says.
 */
export const moduleSchema = z.object({
  answer: z.string().nullable(),
  keyTakeaways: z.array(z.string()).nullable(),
  faq: z.array(z.object({ question: z.string(), answer: z.string() })).nullable(),
})
type ModuleOutput = (typeof moduleSchema)['_output']

type Modular = {
  title: string
  perex: string
  content: string
  answer?: string
  keyTakeaways?: string[]
  faq?: { question: string; answer: string }[]
}

/** What the `answer` column holds. Forty to sixty words take about 400 characters in every language measured. */
export const ANSWER_MAX = 600

/**
 * An answer past the column's length is a paragraph, not the direct answer. It is emptied, so it is written
 * again from the article like a missing one: cutting it would end mid-thought, and the schema's old limit of
 * 600 failed the whole generation on one such answer.
 */
export const dropLongAnswer = <T extends { answer?: string }>(draft: T): T =>
  (draft.answer?.length ?? 0) > ANSWER_MAX ? { ...draft, answer: '' } : draft

/** Which of the fields the article still needs; null when none, so no call is made. Without a format, `modules` is the set. */
export const missingModules = (draft: Modular, format?: ArticleFormat, modules?: readonly ArticleModule[]) => {
  const selected = format ? selectedModulesFor(format, modules) : modules
  if (!selected) return null
  const wants = {
    answer: selected.includes('answer') && !draft.answer?.trim(),
    keyTakeaways: selected.includes('takeaways') && (draft.keyTakeaways?.length ?? 0) < 2,
    faq: selected.includes('faq') && (draft.faq?.length ?? 0) < 2,
  }
  return wants.answer || wants.keyTakeaways || wants.faq ? wants : null
}

export const buildModulePrompt = (
  assignment: string,
  draft: Modular,
  wants: NonNullable<ReturnType<typeof missingModules>>,
) =>
  `
${assignment}

The article below is final: do not rewrite it. Return only its missing fields, in the article's language, stating only what the article states:
- "answer": ${wants.answer ? 'the direct answer to the title, 40-60 words, naming the subject.' : 'return null.'}
- "keyTakeaways": ${wants.keyTakeaways ? '2-4 distinct standalone facts.' : 'return null.'}
- "faq": ${wants.faq ? '2-5 questions a reader would actually type, each with its answer.' : 'return null.'}

Title: ${draft.title}
Perex: ${draft.perex}

${draft.content}
`.trim()

/** A field that carries a number, name or quotation the article and its grounding lack is dropped, not published. */
export const applyModules = <T extends Modular>(draft: T, output: ModuleOutput, grounding: string): T => {
  const known = [draft.title, draft.perex, draft.content, grounding].join('\n')
  const supported = (text: string) => !hasNewSpecific(text, known)
  const answer = output.answer?.trim()
  const keyTakeaways = output.keyTakeaways?.map((item) => item.trim()).filter(Boolean) ?? []
  const faq = (output.faq ?? [])
    .map((entry) => ({ question: entry.question.trim(), answer: entry.answer.trim() }))
    .filter((entry) => entry.question && entry.answer && supported(`${entry.question} ${entry.answer}`))
  return {
    ...draft,
    ...(answer && answer.length <= ANSWER_MAX && !draft.answer?.trim() && supported(answer) ? { answer } : {}),
    ...(keyTakeaways.length >= 2 && (draft.keyTakeaways?.length ?? 0) < 2 && keyTakeaways.every(supported)
      ? { keyTakeaways: keyTakeaways.slice(0, 4) }
      : {}),
    ...(faq.length >= 2 && (draft.faq?.length ?? 0) < 2 ? { faq: faq.slice(0, 5) } : {}),
  }
}
