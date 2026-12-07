// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

const { generateText } = vi.hoisted(() => ({ generateText: vi.fn() }))
vi.mock('ai', async (importOriginal) => ({ ...(await importOriginal<typeof import('ai')>()), generateText }))

await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
vi.stubGlobal('aiModel', (role: string) => `model:${role}`)

const { answerOpenPointsPrompt, openAssignmentPoints } = await import('../../../server/utils/ai/assignmentCoverage')

const assignment = 'Pustili jsme podlahové topení a objevily se spáry. Vysvětlete, jak podlahu po létě postupně nahřát.'
const draft = { title: 'Spáry po zapnutí topení', content: '<h2>Nahřívání</h2><p>Topte pozvolna.</p>' }

describe('points of the assignment without a concrete answer', () => {
  it('asks the check with the assignment and the article as plain text, and returns the open points', async () => {
    generateText.mockResolvedValueOnce({
      output: { open: [' How fast to raise the temperature after summer ', ''] },
      usage: { totalTokens: 120 },
    })
    const result = await openAssignmentPoints(assignment, draft)

    expect(result).toEqual({ open: ['How fast to raise the temperature after summer'], tokens: 120 })
    const call = generateText.mock.calls[0]![0]
    expect(call.model).toBe('model:assignmentCheck')
    expect(call.prompt).toContain(assignment)
    expect(call.prompt).toContain('Topte pozvolna.')
    expect(call.prompt).not.toContain('<p>')
  })

  it('hands the writer its draft and the open points, and keeps the rest as it is', () => {
    const prompt = answerOpenPointsPrompt(assignment, draft, ['How fast to raise the temperature after summer'])
    expect(prompt.startsWith(assignment)).toBe(true)
    expect(prompt).toContain(JSON.stringify(draft))
    expect(prompt).toContain('- How fast to raise the temperature after summer')
    expect(prompt).toContain('everything else as it is')
  })
})
