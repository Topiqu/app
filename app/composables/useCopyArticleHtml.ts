/** Copies an article for another website: rich text for a visual editor, the source for a code field. */
export function useCopyArticleHtml() {
  const { t } = useI18n()
  const toast = useToast()
  const copying = shallowRef(false)

  const copyHtml = async (id: string, language?: string) => {
    copying.value = true
    const article = $fetch<{ html: string }, '/api/articles/:id/html'>(
      `/api/articles/${id}/html` as '/api/articles/:id/html',
      { query: { language } },
    )
    const as = (type: string) => article.then(({ html }) => new Blob([html], { type }))
    try {
      // Safari allows the write only inside the click, so it gets the request as a promise.
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/html': as('text/html'), 'text/plain': as('text/plain') }),
      ])
      toast.add({ color: 'success', title: t('articles.export.html.copied') })
    } catch {
      toast.add({ color: 'error', title: t('articles.export.html.failed') })
    } finally {
      copying.value = false
    }
  }

  return { copying, copyHtml }
}
