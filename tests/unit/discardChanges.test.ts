// @vitest-environment nuxt
import { describe, expect, it, vi } from 'vitest'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'

const { add } = vi.hoisted(() => ({ add: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add }))
mockNuxtImport('useI18n', () => () => ({ t: (key: string) => key }))

describe('useDiscardChanges', () => {
  it('offers the discarded edits back from the toast', () => {
    const restore = vi.fn()
    useDiscardChanges()(restore)

    const toast = add.mock.calls[0]![0]
    expect(toast.title).toBe('common.messages.changesDiscarded')
    expect(toast.actions).toHaveLength(1)
    toast.actions[0].onClick()
    expect(restore).toHaveBeenCalledOnce()
  })
})
