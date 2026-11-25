<template>
  <div
    class="sticky top-0 z-10 min-w-0 max-w-full overflow-hidden rounded-t-[var(--topiqu-surface-radius)] border-b border-default bg-default px-1 py-1.5 sm:px-2 xl:top-[var(--editor-command-bar-height,0px)]"
    data-editor-toolbar
  >
    <div class="flex min-w-0 max-w-full items-start gap-1" role="toolbar" :aria-label="$t('articles.editor.title')">
      <div
        class="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-x-contain"
        :class="{ 'max-sm:flex-wrap max-sm:overflow-x-visible': moreOpen }"
      >
        <UFieldGroup class="shrink-0">
          <UButton
            icon="mdi:undo"
            color="neutral"
            variant="ghost"
            :title="sk($t('articles.editor.toolbar.undo'), 'Mod+Z')"
            :aria-label="$t('articles.editor.toolbar.undo')"
            :disabled="!editor.can().undo()"
            @click="run((c) => c.undo())"
          />
          <UButton
            icon="mdi:redo"
            color="neutral"
            variant="ghost"
            :title="sk($t('articles.editor.toolbar.redo'), 'Mod+Shift+Z')"
            :aria-label="$t('articles.editor.toolbar.redo')"
            :disabled="!editor.can().redo()"
            @click="run((c) => c.redo())"
          />
        </UFieldGroup>

        <div class="w-32 shrink-0 sm:w-40">
          <USelectMenu
            v-model="headingValue"
            valueKey="value"
            labelKey="label"
            :searchInput="false"
            :items="headingItems"
            :aria-label="headingLabel"
            :ui="{ base: 'whitespace-nowrap' }"
          />
        </div>

        <UFieldGroup class="shrink-0">
          <UButton
            icon="mdi:format-list-bulleted"
            color="neutral"
            variant="ghost"
            :title="sk($t('articles.editor.toolbar.bulletList'), 'Mod+Shift+8')"
            :aria-label="$t('articles.editor.toolbar.bulletList')"
            :active="editor.isActive('bulletList')"
            @click="run((c) => c.toggleBulletList())"
          />
          <UButton
            icon="mdi:format-list-numbered"
            color="neutral"
            variant="ghost"
            :title="sk($t('articles.editor.toolbar.numberedList'), 'Mod+Shift+7')"
            :aria-label="$t('articles.editor.toolbar.numberedList')"
            :active="editor.isActive('orderedList')"
            @click="run((c) => c.toggleOrderedList())"
          />
          <UButton
            icon="mdi:format-quote-open"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.blockquote')"
            :aria-label="$t('articles.editor.toolbar.blockquote')"
            :active="editor.isActive('blockquote')"
            @click="toggleBlockquote"
          />
        </UFieldGroup>

        <UFieldGroup class="shrink-0">
          <FileInput :uploadImage="onUploadFile" @close="emit('focusEditor')" />
          <UButton
            icon="mdi:image-plus"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertImage')"
            :aria-label="$t('articles.editor.toolbar.insertImage')"
            @click="emit('openLink', { type: 'image' })"
          />
          <UButton
            icon="mdi:image-multiple-outline"
            color="neutral"
            variant="ghost"
            :title="$t('media.choose')"
            :aria-label="$t('media.choose')"
            @click="emit('openMedia')"
          />
          <UButton
            icon="mdi:link"
            color="neutral"
            variant="ghost"
            :title="sk($t('articles.editor.toolbar.link'), 'Mod+K')"
            :aria-label="$t('articles.editor.toolbar.link')"
            :active="editor.isActive('link')"
            @click="emit('openLink', { type: 'link', url: editor.getAttributes('link').href })"
          />
          <UButton
            icon="mdi:youtube"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertYoutube')"
            :aria-label="$t('articles.editor.toolbar.insertYoutube')"
            @click="emit('openLink', { type: 'youtube' })"
          />
          <UButton
            icon="mdi:poll"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertPoll')"
            :aria-label="$t('articles.editor.toolbar.insertPoll')"
            @click="emit('insertPoll')"
          />
          <UButton
            icon="mdi:help-circle-outline"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertQuiz')"
            :aria-label="$t('articles.editor.toolbar.insertQuiz')"
            @click="emit('insertQuiz')"
          />
          <UButton
            icon="mdi:bullhorn-outline"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertCta')"
            :aria-label="$t('articles.editor.toolbar.insertCta')"
            @click="emit('insertCta')"
          />
          <UButton
            icon="mdi:shopping-outline"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertProduct')"
            :aria-label="$t('articles.editor.toolbar.insertProduct')"
            @click="emit('openProductPicker')"
          />
          <UButton
            icon="mdi:twitter"
            :class="optionalClass"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertXPost')"
            :aria-label="$t('articles.editor.toolbar.insertXPost')"
            @click="emit('openXPostPrompt')"
          />
        </UFieldGroup>

        <UFieldGroup class="shrink-0" :class="optionalClass">
          <UButton
            v-for="a in alignments"
            :key="a"
            :icon="`i-mdi-format-align-${a}`"
            color="neutral"
            variant="ghost"
            :title="$t(`articles.editor.toolbar.align${a[0]!.toUpperCase() + a.slice(1)}`)"
            :aria-label="$t(`articles.editor.toolbar.align${a[0]!.toUpperCase() + a.slice(1)}`)"
            :active="editor.isActive({ textAlign: a })"
            @click="run((c) => c.setTextAlign(a))"
          />
        </UFieldGroup>
        <UFieldGroup class="shrink-0" :class="optionalClass">
          <UButton
            icon="mdi:format-indent-increase"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.indent')"
            :aria-label="$t('articles.editor.toolbar.indent')"
            @click="run((c) => c.indent())"
          />
          <UButton
            icon="mdi:format-indent-decrease"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.outdent')"
            :aria-label="$t('articles.editor.toolbar.outdent')"
            @click="run((c) => c.outdent())"
          />
        </UFieldGroup>

        <UFieldGroup class="shrink-0" :class="optionalClass">
          <UButton
            icon="mdi:minus"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.horizontalRule')"
            :aria-label="$t('articles.editor.toolbar.horizontalRule')"
            @click="run((c) => c.setHorizontalRule())"
          />
          <UButton
            icon="mdi:format-clear"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.clearFormatting')"
            :aria-label="$t('articles.editor.toolbar.clearFormatting')"
            @click="run((c) => c.clearNodes())"
          />
        </UFieldGroup>

        <UFieldGroup class="shrink-0" :class="optionalClass">
          <UButton
            icon="mdi:table-plus"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertTable')"
            :aria-label="$t('articles.editor.toolbar.insertTable')"
            @click="run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))"
          />
          <UButton
            icon="mdi:information-box-outline"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertCallout')"
            :aria-label="$t('articles.editor.toolbar.insertCallout')"
            :active="editor.isActive('callout')"
            @click="emit('insertCallout')"
          />
          <UButton
            icon="mdi:scale-balance"
            color="neutral"
            variant="ghost"
            :title="$t('articles.editor.toolbar.insertProsCons')"
            :aria-label="$t('articles.editor.toolbar.insertProsCons')"
            @click="emit('insertProsCons')"
          />
        </UFieldGroup>

        <UButton
          icon="mdi:creation-outline"
          color="primary"
          variant="soft"
          class="shrink-0 max-sm:px-3"
          :title="$t('articles.editor.aiEdit.wholeContent')"
          :aria-label="$t('articles.editor.aiEdit.wholeContent')"
          :aria-expanded="rewritePromptOpen"
          :active="rewritePromptOpen"
          :loading="rewritePending === 'document'"
          :disabled="rewritePending !== null"
          @click="rewritePromptOpen = !rewritePromptOpen"
        >
          <span class="max-sm:sr-only">{{ $t('articles.editor.aiEdit.text.improve') }}</span>
        </UButton>

        <TiptapColorPicker v-model="textColor" :class="optionalClass" />
        <TiptapCharacterCount :editor :limit class="shrink-0 max-sm:hidden sm:ml-auto" />
      </div>
      <UButton
        icon="mdi:dots-horizontal"
        color="neutral"
        variant="ghost"
        square
        class="shrink-0 sm:hidden"
        :aria-label="$t('common.actions.more')"
        :title="$t('common.actions.more')"
        :aria-expanded="moreOpen"
        :active="moreOpen"
        @click="moreOpen = !moreOpen"
      />
    </div>
    <div v-if="rewritePromptOpen" class="border-t border-default px-2 py-1.5">
      <TiptapRewritePrompt
        scope="document"
        :pending="rewritePending === 'document'"
        class="max-w-xl"
        @cancel="rewritePromptOpen = false"
        @submit="submitRewritePrompt"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Level } from '@tiptap/extension-heading'
import type { Editor, ChainedCommands } from '@tiptap/vue-3'

const { editor, limit } = defineProps<{ editor: Editor; limit: number }>()

const emit = defineEmits<{
  (e: 'openLink', payload: { type: 'link' | 'image' | 'youtube'; url?: string }): void
  (e: 'uploadFile', files: FileList | null): void
  (
    e:
      | 'insertPoll'
      | 'insertQuiz'
      | 'insertCta'
      | 'insertCallout'
      | 'insertProsCons'
      | 'focusEditor'
      | 'openMedia'
      | 'openProductPicker'
      | 'openXPostPrompt',
  ): void
}>()

const sk = useTiptapShortcuts()
const { pending: rewritePending, rewriteAll } = useTiptapRewrite(editor)
const rewritePromptOpen = shallowRef(false)
const submitRewritePrompt = async (instruction: string) => {
  if (await rewriteAll(instruction)) rewritePromptOpen.value = false
}
const alignments = ['left', 'center', 'right', 'justify'] as const

const moreOpen = shallowRef(false)
const optionalClass = computed(() => (moreOpen.value ? undefined : 'max-sm:hidden'))
const collapse = () => (moreOpen.value = false)
// The expanded toolbar is sticky and tall, so returning to the text must give the room back.
onMounted(() => editor.on('focus', collapse))
onBeforeUnmount(() => editor.off('focus', collapse))

const run = (fn: (c: ChainedCommands) => ChainedCommands) => {
  collapse()
  fn(editor.chain().focus()).run()
}

const onUploadFile = async (files: FileList | null) => {
  emit('uploadFile', files)
}

const headingItems = computed<Array<{ label: string; value: string; icon?: string }>>(() => [
  { value: 'p', label: $t('articles.editor.toolbar.paragraph'), icon: 'mdi:format-paragraph' },
  { value: 'h1', label: $t('articles.editor.toolbar.heading', { level: 1 }), icon: 'mdi:format-header-1' },
  { value: 'h2', label: $t('articles.editor.toolbar.heading', { level: 2 }), icon: 'mdi:format-header-2' },
  { value: 'h3', label: $t('articles.editor.toolbar.heading', { level: 3 }), icon: 'mdi:format-header-3' },
  { value: 'h4', label: $t('articles.editor.toolbar.heading', { level: 4 }), icon: 'mdi:format-header-4' },
  { value: 'h5', label: $t('articles.editor.toolbar.heading', { level: 5 }), icon: 'mdi:format-header-5' },
  { value: 'h6', label: $t('articles.editor.toolbar.heading', { level: 6 }), icon: 'mdi:format-header-6' },
])

// The name contains the visible value (WCAG 2.5.3), so a voice command for what is on screen reaches it.
const headingLabel = computed(() =>
  $t('articles.editor.toolbar.textStyle', {
    style: headingItems.value.find((item) => item.value === headingValue.value)?.label ?? '',
  }),
)

const headingValue = computed({
  get: () => {
    for (let n = 1 as Level; n <= 6; n++) if (editor.isActive('heading', { level: n })) return `h${n}`
    return 'p'
  },
  set: (v: string) => {
    if (v === 'p') return run((c) => c.setParagraph())
    run((c) => c.toggleHeading({ level: Number(v.slice(1)) as Level }))
  },
})

const textColor = computed({
  get: () => editor.getAttributes('textStyle').color || '',
  // No focus(): moving focus into the editor dismisses the open picker popover.
  set: (v: string) => (v ? editor.chain().setColor(v) : editor.chain().unsetColor()).run(),
})

const toggleBlockquote = () => {
  if (editor.isActive('blockquote')) run((c) => c.unsetBlockquote())
  else run((c) => c.setParagraph().setBlockquote())
}
</script>
