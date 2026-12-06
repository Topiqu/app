import type {
  ArticleFactCheckHistory,
  FactCheckHistoryEntry,
  FactCheckRevision,
} from '~~/shared/types/articleFactCheck'

import { articleFactCheckSnapshot as snapshot } from '~~/shared/utils/articleFactCheck'

export type ArticleFactCheckState = 'idle' | 'running' | 'complete' | 'stale' | 'error'
export type ArticleFactCheckErrorKind =
  'invalid-request' | 'not-configured' | 'not-in-plan' | 'rate-limited' | 'service-unavailable' | 'unknown'

const ERROR_KINDS: Record<number, ArticleFactCheckErrorKind> = {
  400: 'invalid-request',
  403: 'not-in-plan',
  429: 'rate-limited',
  502: 'service-unavailable',
  503: 'service-unavailable',
  504: 'service-unavailable',
}

type FactCheckTarget = FactCheckRevision & { dirty: boolean }

export const useArticleFactCheck = (
  input: MaybeRefOrGetter<ArticleFactCheckInput>,
  target: MaybeRefOrGetter<FactCheckTarget | null> = null,
) => {
  const state = shallowRef<ArticleFactCheckState>('idle')
  const result = shallowRef<ArticleFactCheckResult | null>(null)
  const failure = shallowRef<unknown>(null)
  const errorKind = shallowRef<ArticleFactCheckErrorKind>('unknown')
  const history = shallowRef<FactCheckHistoryEntry[]>([])
  const historyPending = shallowRef(false)
  const historyError = shallowRef(false)
  let analyzedSnapshot = ''
  let historyController: AbortController | undefined
  let historySequence = 0
  let disposed = false
  let controller: AbortController | undefined
  onScopeDispose(() => {
    disposed = true
    controller?.abort()
    historyController?.abort()
    historySequence++
  })

  const canRun = computed(() => htmlToText(toValue(input).content).length >= 20)

  watch(
    () => snapshot(toValue(input)),
    (value) => {
      if (result.value && value !== analyzedSnapshot && state.value !== 'running') state.value = 'stale'
    },
  )

  const targetOf = () => toValue(target)
  const loadHistory = async (reportId?: string, preserveResult = false) => {
    const revision = targetOf()
    if (!revision || disposed || state.value === 'running') return
    historyController?.abort()
    const sequence = ++historySequence
    historyController = new AbortController()
    historyPending.value = true
    historyError.value = false
    try {
      const response = await $fetch<ArticleFactCheckHistory, '/api/articles/:id/fact-check-history'>(
        `/api/articles/${revision.articleId}/fact-check-history` as '/api/articles/:id/fact-check-history',
        { query: reportId ? { reportId } : undefined, signal: historyController.signal },
      )
      if (disposed || sequence !== historySequence || targetOf()?.articleId !== revision.articleId) return
      history.value = response.entries
      if (!preserveResult && (reportId || !result.value || result.value.saved)) {
        result.value = response.report
        analyzedSnapshot = snapshot(toValue(input))
        state.value = response.report
          ? response.report.saved?.editVersion === targetOf()?.editVersion && !targetOf()?.dirty
            ? 'complete'
            : 'stale'
          : 'idle'
      }
    } catch {
      if (!disposed && sequence === historySequence) historyError.value = true
    } finally {
      if (!disposed && sequence === historySequence) {
        historyPending.value = false
        historyController = undefined
      }
    }
  }

  watch(
    () => targetOf()?.articleId ?? null,
    (id, previous) => {
      historyController?.abort()
      historySequence++
      history.value = []
      historyError.value = false
      historyPending.value = false
      if (previous !== undefined && id !== previous) {
        controller?.abort()
        controller = undefined
        result.value = null
        state.value = 'idle'
      }
      if (id && import.meta.client) void loadHistory()
    },
    { immediate: true },
  )

  watch(
    () => targetOf()?.editVersion,
    (version) => {
      if (result.value?.saved && result.value.saved.editVersion !== version && state.value !== 'running')
        state.value = 'stale'
    },
  )

  const run = async () => {
    if (disposed || !canRun.value || state.value === 'running') return
    const value = toValue(input)
    const current = { ...value, sources: [...value.sources] }
    const revision = targetOf()
    historyController?.abort()
    historySequence++
    historyPending.value = false
    const runSnapshot = snapshot(current)
    const request = new AbortController()
    controller = request
    state.value = 'running'
    failure.value = null
    errorKind.value = 'unknown'
    try {
      const report = await $fetch<ArticleFactCheckResult, '/api/articles/fact-check'>('/api/articles/fact-check', {
        method: 'POST',
        body: {
          ...current,
          ...(revision ? { revision: { articleId: revision.articleId, editVersion: revision.editVersion } } : {}),
        },
        signal: request.signal,
      })
      if (disposed || controller !== request) return
      result.value = report
      analyzedSnapshot = runSnapshot
      state.value =
        snapshot(toValue(input)) === runSnapshot &&
        (!report.saved || targetOf()?.editVersion === report.saved.editVersion)
          ? 'complete'
          : 'stale'
      if (report.saved) {
        history.value = [report.saved, ...history.value.filter((entry) => entry.id !== report.saved!.id)].slice(0, 50)
        void loadHistory(undefined, true)
      }
    } catch (error) {
      if (disposed || controller !== request) return
      failure.value = error
      const { statusCode, data } = (error ?? {}) as { statusCode?: number; data?: { data?: { code?: string } } }
      errorKind.value =
        data?.data?.code === 'AI_NOT_CONFIGURED'
          ? 'not-configured'
          : (statusCode && ERROR_KINDS[statusCode]) || 'unknown'
      state.value = 'error'
    } finally {
      if (controller === request) controller = undefined
    }
  }

  return { state, result, failure, errorKind, canRun, run, history, historyPending, historyError, loadHistory }
}
