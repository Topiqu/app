export const useCacheInvalidation = () => {
  const queryCache = useQueryCache()

  const invalidateArticles = () =>
    Promise.all([queryCache.invalidateQueries({ key: queryKeys.articles.all }), refreshClientSiteStatus()])
  const invalidateAgency = () => queryCache.invalidateQueries({ key: queryKeys.agency.overview })
  const invalidateArticleLists = () =>
    Promise.all([queryCache.invalidateQueries({ key: queryKeys.articles.lists }), invalidateAgency()])
  const invalidateArticleDetail = (articleId: string) =>
    queryCache.invalidateQueries({ key: queryKeys.articles.detail(articleId) })
  const invalidateTags = () => queryCache.invalidateQueries({ key: queryKeys.tags.all })
  const invalidateStats = () => queryCache.invalidateQueries({ key: queryKeys.stats.all })
  const invalidateArticlesAndStats = () => Promise.all([invalidateArticles(), invalidateStats(), invalidateAgency()])
  const invalidateEditorialReports = () => Promise.all([invalidateStats(), invalidateAgency()])
  const invalidateClients = () => queryCache.invalidateQueries({ key: queryKeys.clients.all })
  const invalidateClientFeatures = () =>
    Promise.all([
      refreshClientSiteStatus(),
      refreshClientSite(),
      invalidateClients(),
      queryCache.invalidateQueries({ key: queryKeys.visibility.all }),
      invalidateStats(),
      queryCache.invalidateQueries({ key: queryKeys.keywordPlan.list }),
      queryCache.invalidateQueries({ key: queryKeys.externalPublications.list }),
      queryCache.invalidateQueries({ key: queryKeys.contentActions.list }),
      queryCache.invalidateQueries({ key: queryKeys.backlinks.list }),
      queryCache.invalidateQueries({ key: queryKeys.domain.status }),
      invalidateArticleLists(),
    ])

  return {
    invalidateArticles,
    invalidateArticleLists,
    invalidateArticleDetail,
    invalidateTags,
    invalidateArticlesAndStats,
    invalidateAgency,
    invalidateEditorialReports,
    invalidateClients,
    invalidateClientFeatures,
  }
}
