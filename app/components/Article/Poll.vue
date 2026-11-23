<template>
  <section :class="ARTICLE_BLOCK_CLASS" :aria-labelledby="headingId" :inert="preview || undefined">
    <p :class="ARTICLE_BLOCK_LABEL_CLASS">{{ $t('articles.poll.label') }}</p>
    <div :id="headingId" role="heading" aria-level="4" class="mt-1 text-lg font-semibold text-highlighted">
      {{ poll.question }}
    </div>

    <ul class="mt-4 space-y-2">
      <li v-for="(opt, i) in poll.options" :key="opt.id || i" class="rounded-md border border-default">
        <div v-if="hasVoted" class="space-y-2 px-3 py-2.5 text-sm">
          <div class="flex items-center gap-2">
            <UIcon
              :name="selectedOption === opt.id ? 'mdi:check-circle' : 'mdi:circle-outline'"
              class="size-5 shrink-0"
              :class="selectedOption === opt.id ? 'text-primary' : 'text-dimmed'"
            />
            <span class="min-w-0 flex-1 text-highlighted">{{ opt.label }}</span>
            <UBadge v-if="selectedOption === opt.id" color="primary" variant="soft" size="sm">
              {{ $t('articles.poll.yourVote') }}
            </UBadge>
            <span class="shrink-0 text-xs text-muted tabular-nums">{{ percentage(opt.id) }}%</span>
          </div>
          <UProgress
            :modelValue="percentage(opt.id)"
            :max="100"
            :color="selectedOption === opt.id ? 'primary' : 'neutral'"
            size="2xs"
          />
        </div>
        <UButton
          v-else
          color="neutral"
          variant="ghost"
          icon="mdi:circle-outline"
          :disabled="voting || !open"
          class="min-h-11 w-full"
          @click="vote(opt.id)"
        >
          <span class="min-w-0 flex-1 text-left text-highlighted">{{ opt.label }}</span>
        </UButton>
      </li>
    </ul>

    <p v-if="!open" class="mt-4 flex items-center gap-1.5 text-sm text-muted">
      <UIcon name="mdi:lock-outline" class="size-4 shrink-0" />
      {{ $t('articles.poll.notOpenYet') }}
    </p>
    <div aria-live="polite">
      <p v-if="hasVoted" class="mt-4 flex items-center gap-1.5 text-sm text-muted">
        <UIcon name="mdi:account-group-outline" class="size-4 shrink-0" />
        {{ `${totalVotes} ${$t('articles.votes').toLowerCase()}` }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { PollOptionData } from '~~/shared/utils/polls'

// `preview` is the editor's look at the block: no counts are fetched and nothing can be voted.
const props = defineProps<{
  poll: { type: string; pollId: string; question: string; options: PollOptionData[] }
  articleId: string
  preview?: boolean
}>()

const headingId = useId()
const { hasVoted, selectedOption, open, voting, totalVotes, percentage, vote } = usePollVotes({
  articleId: () => (props.preview ? '' : props.articleId),
  pollId: () => props.poll.pollId,
  options: () => props.poll.options,
})
</script>
