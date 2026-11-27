<template>
  <node-view-wrapper class="not-prose my-8" contenteditable="false">
    <div
      v-if="editable"
      role="group"
      :aria-label="$t('articles.poll.label')"
      class="mb-2 flex justify-end gap-1"
      @mousedown.stop
    >
      <UButton size="xs" color="neutral" variant="ghost" icon="mdi:pencil-outline" @click.stop.prevent="open = true">
        {{ $t('common.actions.edit') }}
      </UButton>
      <UButton size="xs" color="error" variant="ghost" icon="mdi:trash-can-outline" @click.stop.prevent="deleteNode()">
        {{ $t('common.actions.delete') }}
      </UButton>
    </div>

    <ArticlePoll :poll="pagePoll" articleId="" preview class="my-0!" />
    <!-- Votes and answers post to the blog; exports carry a static copy (`server/utils/articleExport.ts`). -->
    <p v-if="editable" class="mt-2 flex items-start gap-1.5 text-xs text-muted">
      <UIcon name="mdi:information-outline" class="mt-px size-4 shrink-0" />
      {{ $t('articles.poll.exportNote') }}
    </p>

    <USlideover v-model:open="open" :title="$t('articles.poll.edit')" :overlay="false">
      <template #body>
        <div class="space-y-5">
          <UFormField :label="$t('articles.poll.question')">
            <UInput
              :modelValue="node.attrs.question"
              :placeholder="$t('articles.poll.questionPlaceholder')"
              class="w-full"
              @update:modelValue="update({ question: String($event ?? '') })"
              @blur="node.attrs.question?.trim() || update({ question: $t('articles.poll.defaultQuestion') })"
            />
          </UFormField>

          <fieldset class="space-y-2">
            <legend class="mb-2 text-sm font-medium text-default">{{ $t('articles.poll.options') }}</legend>
            <div v-for="(opt, i) in options" :key="i" class="flex items-center gap-2">
              <UInput
                :modelValue="opt.label"
                :aria-label="$t('articles.poll.option', { index: i + 1 })"
                :placeholder="$t('articles.poll.optionPlaceholder')"
                class="min-w-0 flex-1"
                @update:modelValue="setLabel(i, String($event ?? ''))"
              />
              <UButton
                v-if="options.length > 1"
                square
                color="neutral"
                variant="ghost"
                icon="mdi:close"
                :aria-label="$t('articles.poll.removeOption', { index: i + 1 })"
                :title="$t('articles.poll.removeOption', { index: i + 1 })"
                @click="remove(i)"
              />
            </div>
            <UButton color="neutral" variant="outline" icon="mdi:plus" block @click="add">
              {{ $t('articles.poll.addOption') }}
            </UButton>
          </fieldset>
        </div>
      </template>
      <template #footer>
        <UButton class="ml-auto" @click="open = false">{{ $t('articles.editor.block.done') }}</UButton>
      </template>
    </USlideover>
  </node-view-wrapper>
</template>

<script setup lang="ts">
import type { PollOptionData } from '~~/shared/utils/polls'

import { normalizePollOptions } from '~~/shared/utils/polls'
import { nodeViewProps, NodeViewWrapper } from '@tiptap/vue-3'

// Read through `props.node` on every render: Tiptap swaps in a new node on undo, a content reload or
// ids stamped on save, and a copy taken at setup kept showing (and writing back) the old options.
// Text is stored as typed, so spaces survive mid-word; `renderHTML` trims it, and an emptied question
// gets its default on blur rather than while the author is retyping it.
const props = defineProps(nodeViewProps)
const { deleteNode } = props
const editable = useTiptapEditable(props.editor)
const open = shallowRef(false)

const options = computed<PollOptionData[]>(() =>
  props.node.attrs.options?.length ? props.node.attrs.options : [{ label: $t('articles.poll.defaultOption') }],
)

// What the page renders: `renderHTML` drops blank options.
const pagePoll = computed(() => ({
  type: 'poll',
  pollId: props.node.attrs.pollId ?? '',
  question: props.node.attrs.question?.trim() || $t('articles.poll.defaultQuestion'),
  options: normalizePollOptions(options.value),
}))

const update = (attrs: { question?: string; options?: PollOptionData[] }) =>
  props.updateAttributes({ id: props.node.attrs.id || crypto.randomUUID(), ...attrs })

const setLabel = (index: number, label: string) =>
  update({ options: options.value.map((option, i) => (i === index ? { ...option, label } : option)) })

const add = () => update({ options: [...options.value, { label: '' }] })

const remove = (index: number) => {
  if (options.value.length > 1) update({ options: options.value.filter((_, i) => i !== index) })
}
</script>
