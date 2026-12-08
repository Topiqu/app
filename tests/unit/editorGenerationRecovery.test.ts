// @vitest-environment nuxt

import { effectScope, reactive, shallowRef } from 'vue'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useArticleGenerationRecovery } from '../../app/composables/useArticleGenerationRecovery'

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
mockNuxtImport('$fetch', () => mocks.fetch)

const setup = (owns = true) => {
  const scope = effectScope()
  const options = {
    ownsGeneration: shallowRef(owns),
    generation: reactive({ sessionId: 'active-session' as string | null, clear: vi.fn() }),
  }
  const recovery = scope.run(() => useArticleGenerationRecovery(options))!
  scopes.push(scope)
  return { ...recovery, options }
}
const scopes: ReturnType<typeof effectScope>[] = []
beforeEach(() => {
  vi.clearAllMocks()
  mocks.fetch.mockResolvedValue({ success: true })
})
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()))

describe('editor generation sessions', () => {
  it('marks the active session once after saving and clears it', async () => {
    const { markGenerationSessionsSaved, options } = setup()
    await markGenerationSessionsSaved()
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.fetch).toHaveBeenCalledWith('/api/articles/generations/active-session', {
      method: 'PATCH',
      body: { action: 'restore' },
    })
    expect(options.generation.clear).toHaveBeenCalledTimes(1)
  })

  it('does not clear a newer running session while acknowledging an older saved one', async () => {
    let finish!: () => void
    mocks.fetch.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    const { markGenerationSessionsSaved, options } = setup()
    const acknowledgement = markGenerationSessionsSaved()
    options.generation.sessionId = 'newer-session'
    finish()
    await acknowledgement
    expect(options.generation.clear).not.toHaveBeenCalled()
  })

  it('leaves another document’s generation alone and keeps the save when the acknowledgement fails', async () => {
    const other = setup(false)
    await other.markGenerationSessionsSaved()
    expect(mocks.fetch).not.toHaveBeenCalled()

    mocks.fetch.mockRejectedValueOnce(new Error('Offline'))
    const { markGenerationSessionsSaved, options } = setup()
    await expect(markGenerationSessionsSaved()).resolves.toBeUndefined()
    expect(options.generation.clear).toHaveBeenCalledTimes(1)
  })

  it('dismisses a discarded session', async () => {
    const { dismissGenerationSession } = setup()
    await dismissGenerationSession('discarded-session')
    expect(mocks.fetch).toHaveBeenCalledWith('/api/articles/generations/discarded-session', {
      method: 'PATCH',
      body: { action: 'dismiss' },
    })
  })
})
