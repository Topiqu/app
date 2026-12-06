<template>
  <section class="rounded-(--topiqu-surface-radius) border border-default">
    <UCollapsible v-model:open="open">
      <UButton
        block
        color="neutral"
        variant="ghost"
        icon="mdi:calendar-month-outline"
        :trailingIcon="open ? 'mdi:chevron-up' : 'mdi:chevron-down'"
        class="justify-between px-4 py-3"
      >
        <span class="flex-1 text-left font-medium">{{ $t('stats.monthlyReport.title') }}</span>
      </UButton>
      <template #content>
        <div class="space-y-4 border-t border-default p-4">
          <p class="text-sm text-muted">{{ $t('stats.monthlyReport.description') }}</p>
          <div v-if="isPending" class="space-y-2" :aria-label="$t('common.loading')" aria-busy="true">
            <USkeleton v-for="i in 4" :key="i" class="h-8 w-full" />
          </div>
          <UAlert
            v-else-if="error || !report"
            color="error"
            :title="$t('common.messages.loadFailedTitle')"
            :actions="[{ label: $t('common.messages.retry'), onClick: () => refetch() }]"
          />
          <template v-else>
            <div class="overflow-x-auto">
              <table class="w-full min-w-[24rem] text-sm">
                <thead class="text-left text-xs text-muted">
                  <tr>
                    <th scope="col" class="pb-3 font-normal">{{ $t('stats.monthlyReport.metric') }}</th>
                    <th scope="col" class="pb-3 text-right font-normal">{{ formatWindow(report.current) }}</th>
                    <th scope="col" class="pb-3 pl-3 text-right font-normal">{{ formatWindow(report.previous) }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr v-for="row in rows" :key="row.label">
                    <th scope="row" class="py-2.5 text-left font-medium">{{ row.label }}</th>
                    <td class="py-2.5 text-right tabular-nums">{{ formatValue(row.current) }}</td>
                    <td class="py-2.5 pl-3 text-right tabular-nums text-muted">{{ formatValue(row.previous) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="report.current.publicationHistoryIncomplete" class="text-xs text-muted">
              {{ $t('stats.coverage.unavailable') }}
            </p>
            <p class="text-xs text-muted">{{ $t('stats.monthlyReport.coverage') }}</p>
            <p class="text-xs text-muted">
              {{ $t('stats.monthlyReport.pending', { count: report.pendingApprovals }) }}
            </p>
            <p
              v-if="report.current.writingHistoryIncomplete || report.previous.writingHistoryIncomplete"
              class="text-xs text-muted"
            >
              {{ $t('stats.monthlyReport.incompleteWriting') }}
            </p>
            <p v-if="report.current.search || report.previous.search" class="text-xs text-muted">
              {{ $t('stats.monthlyReport.searchCoverage') }}
              {{
                [report.current.search, report.previous.search]
                  .filter(Boolean)
                  .map((search) => search && `${search.from} – ${search.through}`)
                  .join(' / ')
              }}
            </p>
            <UButton color="neutral" variant="outline" size="sm" icon="mdi:tray-arrow-down" @click="download">
              {{ $t('stats.monthlyReport.export') }}
            </UButton>
          </template>
        </div>
      </template>
    </UCollapsible>
  </section>
</template>

<script setup lang="ts">
import type { InternalApi } from 'nitropack'

type Report = InternalApi['/api/stats/monthly-report']['get']
type Period = Report['current']
const { t, locale } = useI18n()
const open = shallowRef(false)
const requestFetch = useRequestFetch()
const { downloadFile } = useExport()
const {
  data: report,
  isPending,
  error,
  refetch,
} = useQuery({
  key: () => [...queryKeys.stats.dashboard, 'monthly-report'],
  query: () => requestFetch<Report>('/api/stats/monthly-report'),
  enabled: () => open.value,
})
const formatWindow = ({ from, to }: Period) => {
  const format = new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeZone: 'UTC' })
  return format.formatRange(new Date(from), new Date(new Date(to).getTime() - 86_400_000))
}
const formatValue = (value: number | null) => (value === null ? '—' : new Intl.NumberFormat(locale.value).format(value))
const rows = computed(() => {
  if (!report.value) return []
  const { current, previous } = report.value
  return [
    { label: t('stats.monthlyReport.firstPublished'), current: current.published, previous: previous.published },
    { label: t('stats.monthlyReport.created'), current: current.created, previous: previous.created },
    { label: t('stats.monthlyReport.generations'), current: current.generations, previous: previous.generations },
    { label: t('stats.monthlyReport.spent'), current: current.articlesSpent, previous: previous.articlesSpent },
    { label: t('stats.monthlyReport.decisions'), current: current.reviewDecisions, previous: previous.reviewDecisions },
    { label: t('stats.monthlyReport.minutes'), current: current.estimatedMinutes, previous: previous.estimatedMinutes },
    {
      label: t('stats.monthlyReport.amount'),
      current: current.estimatedAmountUsd,
      previous: previous.estimatedAmountUsd,
    },
    { label: t('stats.totalViews.title'), current: current.views, previous: previous.views },
    {
      label: t('stats.monthlyReport.clicks'),
      current: current.search?.clicks ?? null,
      previous: previous.search?.clicks ?? null,
    },
    {
      label: t('stats.monthlyReport.impressions'),
      current: current.search?.impressions ?? null,
      previous: previous.search?.impressions ?? null,
    },
  ]
})
const download = () => {
  if (!report.value) return
  const periods = [report.value.current, report.value.previous]
  const cell = (value: string | number | boolean | null) =>
    value === null ? '' : `"${String(value).replaceAll('"', '""')}"`
  const csv = [
    [
      'from_inclusive',
      'to_exclusive',
      'published',
      'publication_history_incomplete',
      'created',
      'generations',
      'articles_spent',
      'review_decisions',
      'estimated_minutes',
      'estimated_amount_usd',
      'writing_history_incomplete',
      'views',
      'gsc_clicks',
      'gsc_impressions',
      'gsc_from',
      'gsc_through',
    ],
    ...periods.map((p) => [
      p.from,
      p.to,
      p.published,
      p.publicationHistoryIncomplete,
      p.created,
      p.generations,
      p.articlesSpent,
      p.reviewDecisions,
      p.estimatedMinutes,
      p.estimatedAmountUsd,
      p.writingHistoryIncomplete,
      p.views,
      p.search?.clicks ?? null,
      p.search?.impressions ?? null,
      p.search?.from ?? null,
      p.search?.through ?? null,
    ]),
  ]
    .map((row) => row.map(cell).join(','))
    .join('\n')
  downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `topiqu-report-${report.value.current.from}.csv`)
}
</script>
