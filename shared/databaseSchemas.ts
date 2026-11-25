import { createSchemaFactory } from '@zenstackhq/zod'

import { schema } from '../generated/zenstack/schema'

const schemaFactory = createSchemaFactory(schema)

// Only what an editor may set; the schema is strict, so any other key fails the request.
// Author, tenant, counters and dates stay server-owned.
export const ArticleUpdateSchema = schemaFactory.makeModelSchema('Article', { optionality: 'all' }).pick({
  language: true,
  slug: true,
  title: true,
  excerpt: true,
  content: true,
  imageUrl: true,
  imageCredit: true,
  coverMediaId: true,
  status: true,
  aiInvolvement: true,
  readingTime: true,
  totalWords: true,
  savedAmount: true,
  savedTimeMinutes: true,
  articleSeriesId: true,
  releaseAt: true,
  allowedComments: true,
  sources: true,
  answer: true,
  keyTakeaways: true,
  faq: true,
  format: true,
  structureVariant: true,
  prompt: true,
})
// Only what a commenter may set; the model's required `userId` comes from the session, not the body.
export const CommentCreateSchema = schemaFactory
  .makeModelSchema('Comment', { optionality: 'defaults' })
  .pick({ content: true, gifUrl: true, articleId: true, parentId: true })
export const CommentReactionSchema = schemaFactory.makeModelSchema('CommentReaction')
export const TagCreateSchema = schemaFactory.makeModelSchema('Tag', { optionality: 'defaults' })

export const models = {
  ClientSiteScalarSchema: schemaFactory.makeModelSchema('ClientSite'),
}
