import { z } from 'zod'
import { generateText, Output } from 'ai'

const proofSchema = z.object({
  edits: z
    .array(
      z.object({
        find: z
          .string()
          .describe('The words to correct, copied exactly from the article with enough of the sentence to be unique'),
        replace: z.string().describe('The same words, corrected'),
      }),
    )
    .describe('Usually a few; empty when the text is clean'),
})

type Proofread = {
  title: string
  perex: string
  answer?: string
  content: string
  faq?: { question: string; answer: string }[]
}

const figures = (text: string) => (text.match(/\d+/g) ?? []).join(' ')
const markup = (text: string) => (text.match(/<[^>]+>/g) ?? []).join('')

/** A correction of language keeps every figure and tag and most of the length; anything else is a rewrite. */
export const isCorrection = (find: string, replace: string) =>
  find !== replace &&
  figures(find) === figures(replace) &&
  markup(find) === markup(replace) &&
  Math.abs(find.length - replace.length) <= Math.max(12, find.length * 0.3)

/**
 * Spelling and grammar by a second model, after the review: a writer chosen for its voice wrote "dají snědst" and
 * left "rule of thumb" in a Czech article, and its own copy desk passed both. Code applies only corrections.
 */
export const proofreadArticle = async <T extends Proofread>(
  draft: T,
  language: Language,
  abortSignal?: AbortSignal,
) => {
  const { output, usage } = await generateText({
    model: aiModel('proofread'),
    maxOutputTokens: 3000,
    providerOptions: aiReasoning('medium'),
    instructions: `You proofread ${LANGUAGE_NAMES[language]} text. Correct only what a proofreader marks: typos, spelling, grammar (agreement, case, verb forms), punctuation, and a word or phrase left in another language. Change nothing else: no fact, number, name or product name, no wording, tone, joke, emoji, sentence order or HTML tag. A colloquial form written on purpose stays. Return an empty list when the text is clean.`,
    prompt: JSON.stringify({
      title: draft.title,
      perex: draft.perex,
      answer: draft.answer,
      faq: draft.faq,
      content: draft.content,
    }),
    output: Output.object({ schema: proofSchema }),
    abortSignal,
  })
  const corrections = output.edits.filter(({ find, replace }) => isCorrection(find, replace))
  const applied = new Set<(typeof corrections)[number]>()
  const fix = (text: string) =>
    corrections.reduce((current, edit) => {
      if (!current.includes(edit.find)) return current
      applied.add(edit)
      return current.split(edit.find).join(edit.replace)
    }, text)
  const corrected = {
    ...draft,
    title: fix(draft.title),
    perex: fix(draft.perex),
    ...(draft.answer ? { answer: fix(draft.answer) } : {}),
    content: fix(draft.content),
    ...(draft.faq
      ? { faq: draft.faq.map((entry) => ({ question: fix(entry.question), answer: fix(entry.answer) })) }
      : {}),
  }
  return {
    draft: corrected,
    applied: corrections.filter((edit) => applied.has(edit)),
    skipped: output.edits.filter((edit) => !applied.has(edit)),
    tokens: usage.totalTokens ?? 0,
  }
}
