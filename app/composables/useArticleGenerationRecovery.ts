/**
 * A saved or discarded generation leaves the activity menu, where an unsaved result of the last day can be
 * opened again: its session is marked on the server. The running generation stays owned by the store.
 */
export const useArticleGenerationRecovery = (options: {
  ownsGeneration: Readonly<Ref<boolean>>
  generation: Pick<ReturnType<typeof useArticleGenerationStore>, 'sessionId' | 'clear'>
}) => {
  const resolveSession = (id: string, action: 'restore' | 'dismiss') =>
    $fetch<unknown, '/api/articles/generations/:id'>(
      `/api/articles/generations/${id}` as '/api/articles/generations/:id',
      { method: 'PATCH', body: { action } },
    )
  const dismissGenerationSession = (id: string) => resolveSession(id, 'dismiss')
  const markGenerationSessionsSaved = async () => {
    const active = options.ownsGeneration.value ? options.generation.sessionId : null
    if (!active) return
    // The article is saved either way; a session left unmarked only stays in the menu until it ages out.
    await resolveSession(active, 'restore').catch(() => undefined)
    // A newer generation may have started while the acknowledgement was on its way.
    if (options.ownsGeneration.value && options.generation.sessionId === active) options.generation.clear()
  }

  return { dismissGenerationSession, markGenerationSessionsSaved }
}
