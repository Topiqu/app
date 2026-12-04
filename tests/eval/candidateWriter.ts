// Writers tried in the prose eval before they earn a place in `ARTICLE_WRITERS`.
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'

import { aiTextPrice } from '../../server/utils/ai/spend'

// USD per million tokens, thinking billed as output. Source: aistudio.google.com/docs/pricing (2026-11-16).
const CANDIDATE_PRICES: Record<string, { input: number; output: number }> = {
  'gemini-4-hydrogen': { input: 1.5, output: 7.5 },
  'gemini-4-neon': { input: 3, output: 15 },
  // Price trackers quoting developers.openai.com/api/docs/pricing (2026-11-24); the same as gpt-6.1-sol.
  'gpt-6.2-sol': { input: 2, output: 10 },
}

export const isCandidateWriter = (model: string) => Object.hasOwn(CANDIDATE_PRICES, model)

export const evalTextPrice = (model: string, input: number) => CANDIDATE_PRICES[model] ?? aiTextPrice(model, input)

export const candidateProvider = (model: string) => (model.startsWith('gpt-') ? 'openai' : 'google')

/** Google reads `GOOGLE_GENERATIVE_AI_API_KEY`, the same variable as `nuxt.config.ts`. */
export const candidateWriter = (model: string) =>
  candidateProvider(model) === 'openai'
    ? createOpenAI({ apiKey: process.env.NUXT_OPEN_AI_API_KEY }).responses(model)
    : createGoogleGenerativeAI()(model)
