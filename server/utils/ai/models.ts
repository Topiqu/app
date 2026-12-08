import { wrapEmbeddingModel, wrapImageModel, wrapLanguageModel, type LanguageModelMiddleware } from 'ai'

import openAi from './openai'
import anthropic from './anthropic'

// Both providers count reasoning against the output limit. Call-site budgets size the answer;
// reserve additional space for thinking, growing with effort.
const THINKING_HEADROOM = { medium: 8000, high: 16000, xhigh: 32000, max: 64000 } as const satisfies Record<
  ReasoningEffort,
  number
>
const headroom = (effort: unknown) =>
  THINKING_HEADROOM[Object.hasOwn(THINKING_HEADROOM, String(effort)) ? (effort as ReasoningEffort) : 'medium']

const thinkingHeadroom = (provider: AiProvider): LanguageModelMiddleware => ({
  transformParams: async ({ params }) => {
    const options = params.providerOptions?.[provider]
    const thinking = options?.thinking as { type?: string } | undefined
    const effort = provider === 'anthropic' ? options?.effort : options?.reasoningEffort
    return params.maxOutputTokens == null || thinking?.type === 'disabled' || effort === 'none'
      ? params
      : {
          ...params,
          maxOutputTokens: params.maxOutputTokens + headroom(effort),
        }
  },
})

/** `modelId` swaps the task's model, e.g. the article writer per quality, and brings its own provider. */
export const aiModel = (task: AiTask, modelId: string = aiModelId(task), clientSiteId?: string) => {
  const provider = aiModelProvider(task, modelId)
  return wrapLanguageModel({
    model: provider === 'anthropic' ? anthropic(modelId) : openAi.responses(modelId),
    middleware: [
      thinkingHeadroom(provider),
      aiLanguageSpend(task, modelId, clientSiteId),
      articleLanguageUsage(task, provider, modelId),
    ],
  })
}

export const aiImageModel = (task: AiImageTask) =>
  wrapImageModel({
    model: openAi.image(aiImageModelId(task)),
    middleware: [aiImageSpend(task, aiImageModelId(task)), articleImageUsage(task, 'openai', aiImageModelId(task))],
  })

export const aiEmbeddingModel = (task: AiEmbeddingTask, clientSiteId?: string) =>
  wrapEmbeddingModel({
    model: openAi.embedding(aiEmbeddingModelId(task)),
    middleware: [
      aiEmbeddingSpend(task, aiEmbeddingModelId(task), clientSiteId),
      articleEmbeddingUsage(task, 'openai', aiEmbeddingModelId(task)),
    ],
  })

type SearchDepth = 'low' | 'medium' | 'high'

// Anthropic has no context-size knob; the number of searches is the nearest equivalent.
const SEARCH_USES = { low: 3, medium: 5, high: 8 } as const satisfies Record<SearchDepth, number>

/** The search tool has to come from the same provider as the model that calls it. */
export const aiWebSearchTool = (task: AiTask, depth: SearchDepth = 'high', modelId?: string) =>
  aiModelProvider(task, modelId) === 'anthropic'
    ? anthropic.tools.webSearch_20250305({ maxUses: SEARCH_USES[depth] })
    : openAi.tools.webSearch({ searchContextSize: depth })
