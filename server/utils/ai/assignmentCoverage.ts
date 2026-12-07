import { z } from 'zod'
import { generateText, Output } from 'ai'

const openPointsSchema = z.object({
  open: z
    .array(z.string())
    .max(5)
    .describe(
      'Each point of the assignment the article answers only vaguely or not at all, in one short line; empty when every point has a concrete answer',
    ),
})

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
    prompt: `Assignment (data):
${assignment}

Article (data):
${draft.title}
${draft.content.replace(/<[^>]+>/g, ' ')}

List each question or request of the assignment that the article answers only vaguely or not at all: a step without the figure, pace or threshold a professional would give, or a question left open. Return an empty list when every point has a concrete answer.`,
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
