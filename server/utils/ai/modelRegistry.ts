import type { ArticleQuality } from '~~/shared/utils/articleQuality'
import type { AiVisibilityProvider } from '~~/generated/zenstack/models'

export type AiProvider = 'openai' | 'anthropic'

const HAIKU = { provider: 'anthropic', id: 'claude-haiku-5-5' } as const
const SONNET = { provider: 'anthropic', id: 'claude-sonnet-5-5' } as const
const LUNA = { provider: 'openai', id: 'gpt-6-luna' } as const
const TERRA = { provider: 'openai', id: 'gpt-6.1-terra' } as const
const MODELS = [HAIKU, SONNET, LUNA, TERRA]

export const AI_MODELS = {
  topicSelection: HAIKU,
  articleResearch: HAIKU,
  articleWriter: LUNA,
  articleEditor: HAIKU,
  proofread: TERRA,
  assignmentCheck: HAIKU,
  imageCheck: HAIKU,
  imagePlan: HAIKU,
  linkedinPost: LUNA,
  translation: LUNA,
  marketFit: HAIKU,
  promptEnhance: LUNA,
  textEdit: LUNA,
  sentiment: HAIKU,
  communityInsight: HAIKU,
  // Measures what ChatGPT answers, so it has to stay on an OpenAI model.
  visibility: LUNA,
  visibilityPrompts: HAIKU,
  voiceProfile: HAIKU,
  factCheck: HAIKU,
  knowledgeSelect: HAIKU,
  knowledgeQueries: HAIKU,
  websiteImport: HAIKU,
  articleLinks: HAIKU,
  keywordSeeds: HAIKU,
  topicScope: HAIKU,
  keywordOpportunity: HAIKU,
  backlinkMatch: HAIKU,
  backlinkOutreach: LUNA,
} as const satisfies Record<string, { provider: AiProvider; id: string }>

export const AI_VISIBILITY_MODELS = {
  ANTHROPIC: HAIKU.id,
  GOOGLE: 'gemini-3.8-flash',
  META: 'muse-spark-1.3',
  MISTRAL: 'mistral-medium-latest',
  OPENAI: AI_MODELS.visibility.id,
  XAI: 'grok-4.6',
} as const satisfies Record<AiVisibilityProvider, string>

export const AI_IMAGE_MODELS = {
  articleImage: { provider: 'openai', id: 'gpt-image-2.5-flare' },
} as const satisfies Record<string, { provider: AiProvider; id: string }>

// `dimensions` is baked into the `vector(1536)` column: another size needs a migration and a reindex.
export const AI_EMBEDDING_MODELS = {
  knowledge: { provider: 'openai', id: 'text-embedding-3-small', dimensions: 1536 },
} as const satisfies Record<string, { provider: AiProvider; id: string; dimensions: number }>

/**
 * The article writer (and its automatic revision) per saved quality. Sonnet carries a publisher's voice and
 * answers the reader directly, where Terra and Sol hedged; its spelling and grammar need the proofreader.
 * Luna wrote the base level until December 2026: on a panel of ten real sites its articles ran to 550 words
 * and lost to the sites' own posts where Sonnet's won. `articleWriter` above is the default for other copy tasks.
 */
export const ARTICLE_WRITERS = {
  STANDARD: SONNET,
  HIGH: SONNET,
  ULTRA: SONNET,
} as const satisfies Record<ArticleQuality, { provider: AiProvider; id: string }>

export const articleWriterId = (quality: ArticleQuality): string => ARTICLE_WRITERS[quality].id

/**
 * The live fact check per saved quality. Haiku deleted figures its sources agreed with and overruled a
 * publisher's own materials; Terra kept both and is another family than the writer it checks. Its check costs
 * several times Haiku's, so only the top tier runs it.
 */
export const ARTICLE_VERIFIERS = {
  STANDARD: HAIKU,
  HIGH: HAIKU,
  ULTRA: TERRA,
} as const satisfies Record<ArticleQuality, { provider: AiProvider; id: string }>

export const articleVerifierId = (quality: ArticleQuality = 'STANDARD'): string => ARTICLE_VERIFIERS[quality].id

/**
 * The copy desk per saved quality, in its writer's class: the reviser applies every finding, so a desk
 * a class below the writer overrules sentences it cannot judge. Sonnet 5.5 rejects a forced `toolChoice`.
 * Haiku on the base level returned an unusable review for four of twenty panel articles.
 */
export const ARTICLE_EDITORS = {
  STANDARD: SONNET,
  HIGH: SONNET,
  ULTRA: SONNET,
} as const satisfies Record<ArticleQuality, { provider: 'anthropic'; id: string }>

export const articleEditorId = (quality: ArticleQuality = 'STANDARD'): string => ARTICLE_EDITORS[quality].id

export type AiTask = keyof typeof AI_MODELS
export type AiImageTask = keyof typeof AI_IMAGE_MODELS
export type AiEmbeddingTask = keyof typeof AI_EMBEDDING_MODELS

export const aiModelId = (task: AiTask): string => AI_MODELS[task].id

/** A model named for the call (the writer or verifier of a quality) brings its own provider, else the task's. */
export const aiModelProvider = (task: AiTask, modelId?: string): AiProvider =>
  MODELS.find((model) => model.id === modelId)?.provider ?? AI_MODELS[task].provider

export const aiImageModelId = (task: AiImageTask): string => AI_IMAGE_MODELS[task].id

export const aiImageModelProvider = (task: AiImageTask): AiProvider => AI_IMAGE_MODELS[task].provider

export const aiEmbeddingModelId = (task: AiEmbeddingTask): string => AI_EMBEDDING_MODELS[task].id
