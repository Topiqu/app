import type { QuizQuestionData } from '~~/shared/utils/polls'

type VoteCounts = Record<string, number>
export type QuizResult = { score: number; total: number; finished: number; lowerShare: number | null }
type QuizState = {
  open: boolean
  questions: { pollId: string; answer: string | null; voteCounts: VoteCounts }[]
  result: QuizResult | null
}

/**
 * The reader's answers to one quiz block, through `GET /api/articles/:id/quiz` and the poll vote endpoint
 * (every question is a poll). `enabled: false` (the editor preview) fetches and posts nothing.
 */
export function useQuizAnswers(source: {
  articleId: MaybeRefOrGetter<string | undefined>
  quizId: MaybeRefOrGetter<string | undefined>
  questions: MaybeRefOrGetter<QuizQuestionData[]>
  enabled: MaybeRefOrGetter<boolean>
}) {
  const { t } = useI18n()
  const toast = useToast()
  const optimisticStatus = useOptimisticStatus()

  // Keyed by pollId.
  const answers = shallowReactive(new Map<string, string>())
  const voteCounts = shallowReactive(new Map<string, VoteCounts>())
  const result = shallowRef<QuizResult | null>(null)
  // False while the article is a draft or scheduled: its admins see the quiz, but it takes no answers.
  const open = shallowRef(true)
  const loaded = shallowRef(false)
  const voting = shallowRef(false)

  const share = (pollId: string, optionId?: string) => {
    const counts = voteCounts.get(pollId) ?? {}
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
    return total && optionId ? Math.round(((counts[optionId] ?? 0) / total) * 100) : 0
  }

  const fetchState = async () => {
    const articleId = toValue(source.articleId)
    const quizId = toValue(source.quizId)
    if (!toValue(source.enabled) || !articleId || !quizId) return
    try {
      const res = await $fetch<QuizState, '/api/articles/:id/quiz'>(
        `/api/articles/${articleId}/quiz` as '/api/articles/:id/quiz',
        { query: { quizId } },
      )
      open.value = res.open !== false
      for (const q of res.questions) {
        voteCounts.set(q.pollId, q.voteCounts)
        if (q.answer) answers.set(q.pollId, q.answer)
      }
      result.value = res.result
    } catch (e) {
      // Answering still works: the vote endpoint rejects a repeated answer on its own.
      console.error('Failed to fetch quiz state:', e)
    } finally {
      loaded.value = true
    }
  }

  const answer = async (pollId?: string, optionId?: string) => {
    // Until the reader's earlier answers load, a click could only collide with one of them.
    if (!toValue(source.enabled) || !loaded.value || !pollId || !optionId) return
    if (answers.has(pollId) || voting.value || !open.value) return
    const previousCounts = voteCounts.get(pollId) ?? {}
    voting.value = true
    answers.set(pollId, optionId)
    voteCounts.set(pollId, { ...previousCounts, [optionId]: (previousCounts[optionId] ?? 0) + 1 })
    optimisticStatus.saving()
    try {
      const res = await $fetch<{ pollResult: string; voteCounts: VoteCounts }, '/api/articles/:id/vote'>(
        `/api/articles/${toValue(source.articleId)}/vote` as '/api/articles/:id/vote',
        { method: 'POST', body: { pollId, optionId } },
      )
      voteCounts.set(pollId, res.voteCounts)
      optimisticStatus.saved()
    } catch (e) {
      answers.delete(pollId)
      voteCounts.set(pollId, previousCounts)
      optimisticStatus.reverted()
      toast.add({ color: 'error', title: fetchErrorMessage(e, t('common.messages.operationFailed')) })
      return
    } finally {
      voting.value = false
    }
    // The comparison with other readers exists only once every question is answered.
    if (toValue(source.questions).every((q) => q.pollId && answers.has(q.pollId))) await fetchState()
  }

  onMounted(() => (toValue(source.enabled) ? fetchState() : (loaded.value = true)))

  return { answers, open, loaded, voting, result, share, answer }
}
