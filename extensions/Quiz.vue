<template>
  <node-view-wrapper class="not-prose my-8" contenteditable="false">
    <div v-if="editable" class="mb-2 flex items-center gap-1">
      <span
        data-drag-handle
        draggable="true"
        aria-hidden="true"
        class="mr-auto flex size-7 cursor-grab items-center justify-center rounded-md text-dimmed hover:text-default active:cursor-grabbing"
      >
        <UIcon name="mdi:drag" class="size-5" />
      </span>
      <div role="group" :aria-label="$t('articles.quiz.label')" class="flex gap-1" @mousedown.stop>
        <UButton size="xs" color="neutral" variant="ghost" icon="mdi:pencil-outline" @click.stop.prevent="open = true">
          {{ $t('common.actions.edit') }}
        </UButton>
        <UButton
          size="xs"
          color="error"
          variant="ghost"
          icon="mdi:trash-can-outline"
          @click.stop.prevent="deleteNode()"
        >
          {{ $t('common.actions.delete') }}
        </UButton>
      </div>
    </div>

    <ArticleQuiz :quiz="pageQuiz" preview class="my-0!" />
    <!-- Votes and answers post to the blog; exports carry a static copy (`server/utils/articleExport.ts`). -->
    <p v-if="editable" class="mt-2 flex items-start gap-1.5 text-xs text-muted">
      <UIcon name="mdi:information-outline" class="mt-px size-4 shrink-0" />
      {{ $t('articles.quiz.exportNote') }}
    </p>

    <USlideover v-model:open="open" :title="$t('articles.quiz.edit')" :overlay="false">
      <template #body>
        <div class="space-y-6">
          <UFormField :label="$t('articles.quiz.title')">
            <UInput
              :modelValue="node.attrs.title ?? ''"
              :maxlength="255"
              class="w-full"
              @update:modelValue="updateAttributes({ title: String($event ?? '') })"
            />
          </UFormField>

          <div
            v-for="(q, qi) in questions"
            :key="qi"
            role="group"
            :aria-labelledby="`${radioName}-heading-${qi}`"
            class="space-y-3 rounded-(--topiqu-surface-radius) border border-default p-4"
          >
            <div class="flex items-center gap-1">
              <p :id="`${radioName}-heading-${qi}`" class="flex-1 text-sm font-semibold text-highlighted">
                {{ $t('articles.quiz.questionNumber', { index: qi + 1 }) }}
              </p>
              <UButton
                square
                size="xs"
                color="neutral"
                variant="ghost"
                icon="mdi:arrow-up"
                :disabled="qi === 0"
                :aria-label="$t('articles.quiz.moveUp', { index: qi + 1 })"
                :title="$t('articles.quiz.moveUp', { index: qi + 1 })"
                @click="move(qi, -1)"
              />
              <UButton
                square
                size="xs"
                color="neutral"
                variant="ghost"
                icon="mdi:arrow-down"
                :disabled="qi === questions.length - 1"
                :aria-label="$t('articles.quiz.moveDown', { index: qi + 1 })"
                :title="$t('articles.quiz.moveDown', { index: qi + 1 })"
                @click="move(qi, 1)"
              />
              <UButton
                v-if="questions.length > 1"
                square
                size="xs"
                color="error"
                variant="ghost"
                icon="mdi:trash-can-outline"
                :aria-label="$t('articles.quiz.removeQuestion', { index: qi + 1 })"
                :title="$t('articles.quiz.removeQuestion', { index: qi + 1 })"
                @click="removeQuestion(qi)"
              />
            </div>

            <UFormField :label="$t('articles.quiz.question')">
              <UInput
                :modelValue="q.question"
                :maxlength="500"
                :placeholder="$t('articles.poll.questionPlaceholder')"
                class="w-full"
                @update:modelValue="setQuestion(qi, { question: String($event ?? '') })"
              />
            </UFormField>

            <div role="radiogroup" :aria-label="$t('articles.quiz.options')" class="space-y-2">
              <p class="text-sm font-medium text-default">{{ $t('articles.quiz.options') }}</p>
              <div v-for="(opt, oi) in q.options" :key="oi" class="flex items-center gap-2">
                <input
                  type="radio"
                  :name="`${radioName}-${qi}`"
                  :checked="!!opt.correct"
                  :aria-label="$t('articles.quiz.markCorrect', { index: oi + 1 })"
                  class="size-5 shrink-0 cursor-pointer accent-(--ui-primary)"
                  @change="markCorrect(qi, oi)"
                />
                <UInput
                  :modelValue="opt.label"
                  :aria-label="$t('articles.poll.option', { index: oi + 1 })"
                  :maxlength="255"
                  :placeholder="$t('articles.poll.optionPlaceholder')"
                  class="min-w-0 flex-1"
                  @update:modelValue="setLabel(qi, oi, String($event ?? ''))"
                />
                <UButton
                  v-if="q.options.length > QUIZ_MIN_OPTIONS"
                  square
                  color="neutral"
                  variant="ghost"
                  icon="mdi:close"
                  :aria-label="$t('articles.quiz.removeOption', { index: oi + 1 })"
                  :title="$t('articles.quiz.removeOption', { index: oi + 1 })"
                  @click="removeOption(qi, oi)"
                />
              </div>
              <UButton
                v-if="q.options.length < QUIZ_MAX_OPTIONS"
                color="neutral"
                variant="outline"
                icon="mdi:plus"
                class="w-full justify-center"
                @click="addOption(qi)"
              >
                {{ $t('articles.poll.addOption') }}
              </UButton>
              <p v-if="!hasAnswer(q)" class="flex items-center gap-1.5 text-sm text-warning">
                <UIcon name="mdi:alert-outline" class="size-4 shrink-0" />
                {{ $t('articles.quiz.correctMissing') }}
              </p>
            </div>

            <UFormField :label="$t('articles.quiz.explanation')" :help="$t('articles.quiz.explanationHelp')">
              <UTextarea
                :modelValue="q.explanation ?? ''"
                :rows="2"
                :maxlength="1000"
                autoresize
                class="w-full"
                @update:modelValue="setQuestion(qi, { explanation: String($event ?? '') })"
              />
            </UFormField>
          </div>

          <UButton
            v-if="questions.length < QUIZ_MAX_QUESTIONS"
            color="neutral"
            variant="outline"
            icon="mdi:plus"
            class="w-full justify-center"
            @click="addQuestion"
          >
            {{ $t('articles.quiz.addQuestion') }}
          </UButton>
          <p v-else class="text-sm text-muted">{{ $t('articles.quiz.questionLimit', { max: QUIZ_MAX_QUESTIONS }) }}</p>
        </div>
      </template>
      <template #footer>
        <UButton class="ml-auto" @click="open = false">{{ $t('articles.editor.block.done') }}</UButton>
      </template>
    </USlideover>
  </node-view-wrapper>
</template>

<script setup lang="ts">
import type { QuizOptionData, QuizQuestionData } from '~~/shared/utils/polls'

import { nodeViewProps, NodeViewWrapper } from '@tiptap/vue-3'
import { normalizeQuizQuestions, QUIZ_MAX_OPTIONS, QUIZ_MAX_QUESTIONS, QUIZ_MIN_OPTIONS } from '~~/shared/utils/polls'

// Read through `props.node` on every render: Tiptap swaps in a new node (undo, a content reload, ids
// stamped on save), so a copy taken at setup would write stale questions back on the next keystroke.
// Text is stored as typed; `renderHTML` trims it and drops blank options.
const props = defineProps(nodeViewProps)
const { deleteNode } = props
const editable = useTiptapEditable(props.editor)
const open = shallowRef(false)
const radioName = useId()

const questions = computed<QuizQuestionData[]>(() => props.node.attrs.questions ?? [])

// What the page renders.
const pageQuiz = computed(() => ({
  quizId: props.node.attrs.quizId ?? undefined,
  title: props.node.attrs.title?.trim() ?? '',
  questions: normalizeQuizQuestions(questions.value),
}))

// The stored HTML drops an option without text, so a blank correct option is no answer at all.
const hasAnswer = (q: QuizQuestionData) => q.options.some((o) => o.correct && o.label.trim())

const setQuestions = (next: QuizQuestionData[]) => props.updateAttributes({ questions: next })

const setQuestion = (index: number, patch: Partial<QuizQuestionData>) =>
  setQuestions(questions.value.map((q, i) => (i === index ? { ...q, ...patch } : q)))

const setOptions = (index: number, options: QuizOptionData[]) => setQuestion(index, { options })

const withCorrect = (options: QuizOptionData[], correctIndex: number) =>
  options.map(({ correct: _, ...o }, i) => (i === correctIndex ? { ...o, correct: true } : o))

const setLabel = (qi: number, oi: number, label: string) =>
  setOptions(
    qi,
    questions.value[qi]!.options.map((o, i) => (i === oi ? { ...o, label } : o)),
  )

const markCorrect = (qi: number, oi: number) => setOptions(qi, withCorrect(questions.value[qi]!.options, oi))

const addOption = (qi: number) => {
  const { options } = questions.value[qi]!
  if (options.length < QUIZ_MAX_OPTIONS) setOptions(qi, [...options, { label: '' }])
}

const removeOption = (qi: number, oi: number) => {
  const { options } = questions.value[qi]!
  if (options.length <= QUIZ_MIN_OPTIONS) return
  const next = options.filter((_, i) => i !== oi)
  // Removing the answer hands the flag to the first option: a question always keeps exactly one.
  setOptions(qi, options[oi]?.correct ? withCorrect(next, 0) : next)
}

// A new question starts with the first option as its answer, so it is never saved unscoreable.
const addQuestion = () => {
  if (questions.value.length >= QUIZ_MAX_QUESTIONS) return
  setQuestions([
    ...questions.value,
    {
      question: $t('articles.quiz.defaultQuestion'),
      options: [1, 2].map((i) => ({
        label: $t('articles.poll.option', { index: i }),
        ...(i === 1 && { correct: true }),
      })),
    },
  ])
}

const removeQuestion = (index: number) => {
  if (questions.value.length > 1) setQuestions(questions.value.filter((_, i) => i !== index))
}

const move = (index: number, by: -1 | 1) => {
  const target = index + by
  if (target < 0 || target >= questions.value.length) return
  const next = [...questions.value]
  ;[next[index], next[target]] = [next[target]!, next[index]!]
  setQuestions(next)
}
</script>
