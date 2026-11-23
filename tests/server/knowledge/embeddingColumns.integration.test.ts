// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest'

import { databaseEnabled, testDb } from '../../helpers/routeHarness'
import { AI_EMBEDDING_MODELS } from '../../../server/utils/ai/modelRegistry'

describe.skipIf(!databaseEnabled)('knowledge embedding columns on PostgreSQL', () => {
  afterAll(() => testDb!.$disconnect())

  it.each(['KnowledgeChunk', 'KnowledgeProductStage'])('sizes %s.embedding for the registered model', async (table) => {
    const [column] = await testDb!.$queryRaw<{ type: string }[]>`
      SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute
      WHERE attrelid = ${`"${table}"`}::regclass AND attname = 'embedding'`
    expect(column?.type).toBe(`vector(${AI_EMBEDDING_MODELS.knowledge.dimensions})`)
  })
})
