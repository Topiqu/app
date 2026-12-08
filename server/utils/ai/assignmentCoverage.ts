import { z } from 'zod'
import { generateText, Output } from 'ai'

export const openPointsSchema = z.object({
  open: z
    .array(z.string())
    .max(3)
    .describe(
      'Each request of the assignment the article leaves without a usable answer, in one short line; usually empty',
    ),
})

/**
 * Only what the assignment itself asks. A broader check found three to five gaps in every article, the case-by-case
 * ones included, and the writer filled "a deadline for a complaint" with the consumer law.
 */
export const openPointsPrompt = (assignment: string, draft: { title: string; content: string }) => `Assignment (data):
${assignment}

Article (data):
${draft.title}
${draft.content.replace(/<[^>]+>/g, ' ')}

List only the questions and requests the assignment itself states that the article leaves without a usable answer. A request is answered when the reader knows what to do. It lacks a concrete answer only where professionals of the field commonly give a figure or a step (a pace, a range, a limit) and the article gives none. Never add a requirement the assignment does not state, never ask for legal procedures or deadlines, and never ask for a threshold that depends on the individual case. Return an empty list when nothing is missing, as is usual.`

/** The points of the assignment a draft leaves without a concrete answer. */
export const openAssignmentPoints = async (
  assignment: string,
  draft: { title: string; content: string },
  abortSignal?: AbortSignal,
) => {
  const result = await generateText({
    model: aiModel('assignmentCheck'),
    maxOutputTokens: 800,
    providerOptions: aiReasoning('medium'),
    prompt: openPointsPrompt(assignment, draft),
    output: Output.object({ schema: openPointsSchema }),
    abortSignal,
  })
  return {
    open: result.output.open.map((point) => point.trim()).filter(Boolean),
    tokens: result.usage.totalTokens ?? 0,
  }
}

export const answerOpenPointsPrompt = (assignment: string, draft: unknown, open: readonly string[]) =>
  `
${assignment}

Your draft (JSON):
${JSON.stringify(draft)}

These points of the assignment have no concrete answer yet:
${open.map((point) => `- ${point}`).join('\n')}
Return the whole article with each of them answered concretely, as a professional of the field answers a customer, and everything else as it is.
`.trim()
