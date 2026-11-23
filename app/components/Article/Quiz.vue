<template>
  <section
    :class="ARTICLE_BLOCK_CLASS"
    :aria-labelledby="quiz.title ? `${labelId} ${titleId}` : labelId"
    :inert="preview || undefined"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <p :id="labelId" :class="ARTICLE_BLOCK_LABEL_CLASS">{{ $t('articles.quiz.label') }}</p>
      <p v-if="total > 1 && !finished" class="text-xs tabular-nums text-muted">
        {{ $t('articles.quiz.progress', { current: index + 1, total }) }}
      </p>
    </div>
    <p v-if="quiz.title" :id="titleId" class="mt-1 text-lg font-semibold text-highlighted">{{ quiz.title }}</p>

    <div v-if="finished" class="mt-4">
      <p
        ref="resultHeading"
        tabindex="-1"
        role="heading"
        aria-level="3"
        class="text-3xl font-semibold tabular-nums text-highlighted outline-none"
      >
        {{ $t('articles.quiz.score', { score, total }) }}
      </p>
      <p v-if="result" class="mt-2 text-sm text-muted">
        {{
          result.lowerShare === null
            ? $t('articles.quiz.firstFinisher')
            : $t('articles.quiz.comparison', { percent: result.lowerShare })
        }}
      </p>
    </div>

    <template v-else-if="current">
      <p
        ref="questionHeading"
        tabindex="-1"
        role="heading"
        aria-level="3"
        class="mt-4 text-base font-semibold text-highlighted outline-none sm:text-lg"
      >
        {{ current.question }}
      </p>

      <ul class="mt-4 space-y-2">
        <!-- The hairline sits on the item: Nuxt UI buttons take no visual utility classes. -->
        <li v-for="opt in current.options" :key="opt.id ?? opt.label" class="rounded-md border border-default">
          <div v-if="chosen" class="flex min-h-11 items-center gap-3 px-3 py-2 text-sm" :class="mark(opt).text">
            <UIcon :name="mark(opt).icon" class="size-5 shrink-0" :class="mark(opt).iconClass" />
            <span class="min-w-0 flex-1">{{ opt.label }}</span>
            <span v-if="mark(opt).notes.length" class="shrink-0 text-xs font-medium" :class="mark(opt).iconClass">
              {{ mark(opt).notes.join(' · ') }}
            </span>
          </div>
          <UButton
            v-else
            color="neutral"
            variant="ghost"
            icon="mdi:circle-outline"
            :disabled="voting || !open"
            class="min-h-11 w-full"
            @click="choose(current.pollId, opt.id)"
          >
            <span class="min-w-0 flex-1 text-left text-highlighted">{{ opt.label }}</span>
          </UButton>
        </li>
      </ul>

      <p v-if="!open" class="mt-4 flex items-center gap-1.5 text-sm text-muted">
        <UIcon name="mdi:lock-outline" class="size-4 shrink-0" />
        {{ $t('articles.quiz.notOpenYet') }}
      </p>
    </template>

    <div aria-live="polite">
      <div v-if="!finished && chosen && current" class="mt-4 space-y-2 border-t border-default pt-4">
        <p class="flex items-start gap-2 font-semibold text-highlighted">
          <UIcon
            :name="answeredCorrectly ? 'mdi:check-circle' : 'mdi:close-circle'"
            class="mt-0.5 size-5 shrink-0"
            :class="answeredCorrectly ? 'text-success' : 'text-error'"
          />
          {{
            answeredCorrectly
              ? $t('articles.quiz.correct')
              : $t('articles.quiz.incorrect', { answer: correctOption?.label ?? '' })
          }}
        </p>
        <p v-if="current.explanation" class="text-sm text-default">{{ current.explanation }}</p>
        <p class="text-sm text-muted">
          {{ $t('articles.quiz.correctShare', { percent: share(current.pollId ?? '', correctOption?.id) }) }}
        </p>
      </div>
    </div>

    <div v-if="!finished && canAdvance" class="mt-5 flex justify-end">
      <UButton ref="advanceButton" color="primary" trailingIcon="mdi:arrow-right" @click="advance">
        {{ isLast ? $t('articles.quiz.showResult') : $t('articles.quiz.next') }}
      </UButton>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import type { QuizOptionData, QuizQuestionData } from '~~/shared/utils/polls'

// `preview` is the editor's node view: the first question as a reader sees it, with no fetching or voting.
const props = defineProps<{
  quiz: { quizId?: string; title: string; questions: QuizQuestionData[] }
  articleId?: string
  preview?: boolean
}>()

const { t } = useI18n()
const labelId = useId()
const titleId = useId()
const questionHeading = useTemplateRef<HTMLElement>('questionHeading')
const resultHeading = useTemplateRef<HTMLElement>('resultHeading')
const advanceButton = useTemplateRef<ComponentPublicInstance>('advanceButton')

const { answers, open, loaded, voting, result, share, answer } = useQuizAnswers({
  articleId: () => props.articleId,
  quizId: () => props.quiz.quizId,
  questions: () => props.quiz.questions,
  enabled: () => !props.preview,
})

const total = computed(() => props.quiz.questions.length)
// `total` means the score screen. Starts at the first unanswered question once the reader's answers load.
const step = shallowRef(0)
const finished = computed(() => !props.preview && step.value >= total.value)
const index = computed(() => Math.min(step.value, Math.max(total.value - 1, 0)))
const current = computed(() => props.quiz.questions[index.value])
const isLast = computed(() => index.value === total.value - 1)

const answerOf = (q?: QuizQuestionData) => (q?.pollId && answers.get(q.pollId)) || null
const chosen = computed(() => answerOf(current.value))
const correctOption = computed(() => current.value?.options.find((o) => o.correct))
const answeredCorrectly = computed(() => !!chosen.value && chosen.value === correctOption.value?.id)
const score = computed(
  () => props.quiz.questions.filter((q) => answerOf(q) && answerOf(q) === q.options.find((o) => o.correct)?.id).length,
)
// A closed quiz can still be browsed, but only an answered one leads to the score.
const canAdvance = computed(() => !props.preview && (chosen.value ? true : !open.value && !isLast.value))

watch(
  loaded,
  () => {
    if (props.preview) return
    const next = props.quiz.questions.findIndex((q) => !answerOf(q))
    step.value = next === -1 ? total.value : next
  },
  { once: true },
)

// The answer replaces the clicked option, so focus moves on to the next step instead of falling to the page.
const choose = (pollId?: string, optionId?: string) => {
  const pending = answer(pollId, optionId)
  nextTick(() => (advanceButton.value?.$el as HTMLElement | undefined)?.focus?.())
  return pending
}

const advance = async () => {
  step.value = index.value + 1
  await nextTick()
  ;(finished.value ? resultHeading : questionHeading).value?.focus()
}

const mark = (opt: QuizOptionData) => {
  const picked = !!opt.id && opt.id === chosen.value
  const notes = [
    ...(picked ? [t('articles.quiz.yourAnswer')] : []),
    ...(opt.correct ? [t('articles.quiz.correctAnswer')] : []),
  ]
  if (opt.correct) return { icon: 'mdi:check-circle', iconClass: 'text-success', text: 'text-highlighted', notes }
  if (picked) return { icon: 'mdi:close-circle', iconClass: 'text-error', text: 'text-highlighted', notes }
  return { icon: 'mdi:circle-outline', iconClass: 'text-dimmed', text: 'text-muted', notes }
}
</script>
