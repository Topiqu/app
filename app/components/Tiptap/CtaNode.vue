<template>
  <NodeViewWrapper class="not-prose my-8" contenteditable="false" data-drag-handle>
    <div
      v-if="editable"
      role="group"
      :aria-label="$t('articles.editor.cta.card')"
      class="mb-2 flex justify-end gap-1"
      @mousedown.stop
    >
      <UButton size="xs" color="neutral" variant="ghost" icon="mdi:pencil-outline" @click.stop.prevent="open = true">
        {{ $t('common.actions.edit') }}
      </UButton>
      <UButton size="xs" color="error" variant="ghost" icon="mdi:trash-can-outline" @click.stop.prevent="deleteNode">
        {{ $t('common.actions.delete') }}
      </UButton>
    </div>

    <!-- As `Article/Parsed.vue` renders it; inert, since the reader's button would navigate the editor away. -->
    <WidgetCta :config inline inert />

    <p v-if="problem" class="mt-2 flex items-start gap-1.5 text-sm text-warning" role="status">
      <UIcon name="mdi:alert-outline" class="mt-0.5 size-4 shrink-0" />
      {{ problem }}
    </p>

    <USlideover v-model:open="open" :title="$t('articles.editor.cta.edit')" :overlay="false">
      <template #body>
        <div class="space-y-4">
          <UFormField :label="$t('articles.editor.cta.title')">
            <UInput
              :modelValue="node.attrs.title"
              :maxlength="CTA_LIMITS.title"
              class="w-full"
              @update:modelValue="(title) => updateAttributes({ title })"
            />
          </UFormField>
          <UFormField :label="$t('articles.editor.cta.text')">
            <UTextarea
              :modelValue="node.attrs.text"
              :maxlength="CTA_LIMITS.text"
              :rows="3"
              autoresize
              class="w-full"
              @update:modelValue="(text) => updateAttributes({ text })"
            />
          </UFormField>
          <UFormField :label="$t('articles.editor.cta.label')">
            <UInput
              :modelValue="node.attrs.label"
              :maxlength="CTA_LIMITS.label"
              class="w-full"
              @update:modelValue="(label) => updateAttributes({ label })"
            />
          </UFormField>
          <UFormField
            :label="$t('articles.editor.cta.url')"
            :help="urlInvalid ? undefined : $t('articles.editor.cta.urlHint')"
            :error="urlInvalid ? $t('articles.editor.cta.urlInvalid') : undefined"
          >
            <UInput
              :modelValue="node.attrs.url"
              type="url"
              inputmode="url"
              placeholder="https://"
              class="w-full"
              @update:modelValue="updateAttributes({ url: String($event ?? '').trim() })"
            />
          </UFormField>
          <UFormField :label="$t('articles.editor.cta.tone')">
            <USelect
              :modelValue="node.attrs.tone"
              :items="tones"
              class="w-full"
              @update:modelValue="(tone) => updateAttributes({ tone })"
            />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <UButton class="ml-auto" @click="open = false">{{ $t('articles.editor.block.done') }}</UButton>
      </template>
    </USlideover>
  </NodeViewWrapper>
</template>

<script setup lang="ts">
import type { CtaConfig } from '~~/shared/utils/widgets'

import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'

// Read through `props.node` on every render: Tiptap swaps in a new node on undo or a content reload.
const props = defineProps(nodeViewProps)
const { deleteNode, updateAttributes } = props
const editable = useTiptapEditable(props.editor)
const open = shallowRef(false)
const { t } = useI18n()

const tones = computed(() => CTA_TONES.map((value) => ({ value, label: t(`articles.editor.cta.tones.${value}`) })))

const config = computed<CtaConfig>(() => {
  const { title, text, label, url, tone } = props.node.attrs
  return { title, text, tone, button: { url: ctaUrl(url) ?? '', label }, image: null }
})

const urlInvalid = computed(() => !ctaUrl(props.node.attrs.url))
// `readCta` leaves such a block out of the page, so the author has to see why here.
const problem = computed(() => {
  if (urlInvalid.value) return t('articles.editor.cta.urlInvalid')
  if (!props.node.attrs.title?.trim() || !props.node.attrs.label?.trim()) return t('articles.editor.cta.incomplete')
  return ''
})
</script>
