const SAMPLE_SIZE = 6

/**
 * Hosts the tenant's feeds sell on, most products first. Only a stand-in for a blog that never gave
 * its website: a feed of someone else's shop would count as the tenant's own, which is why stored
 * citations were not rewritten by it.
 */
const shopHosts = async (clientSiteId: string) =>
  (
    await prisma.$queryRaw<{ host: string }[]>`
      SELECT lower(split_part(split_part("url", '://', 2), '/', 1)) AS host
      FROM "KnowledgeProduct" WHERE "clientSiteId" = ${clientSiteId}
      GROUP BY 1 ORDER BY count(*) DESC LIMIT 5
    `
  ).flatMap((row) => toHostname(row.host) || [])

/** Cited pages that are a product of the shop, by the address the feed gives them. */
const citedProducts = async (clientSiteId: string, rows: readonly { normalizedUrl: string; owned: boolean }[]) => {
  // The shop's front page is in every product address, so it would match the whole catalog.
  const urls = rows
    .filter((row) => row.owned && new URL(row.normalizedUrl).pathname !== '/')
    .map((row) => row.normalizedUrl)
  if (!urls.length) return new Map<string, string>()
  const products = await prisma.knowledgeProduct.findMany({
    // Feeds write the address with or without `www` and a trailing slash; the citation is normalised.
    where: {
      clientSiteId,
      OR: urls.map((url) => ({ url: { contains: url.slice('https://'.length), mode: 'insensitive' as const } })),
    },
    select: { name: true, url: true },
    take: 50,
  })
  return new Map(products.map((product): [string, string] => [normalizeCitationUrl(product.url) ?? '', product.name]))
}

const citationRows = (
  sources: readonly { sourceType: string; url?: string; title?: string }[],
  ownedDomains: readonly string[],
) => {
  const seen = new Set<string>()
  return sources.flatMap((source, position) => {
    if (source.sourceType !== 'url' || !source.url) return []
    const normalizedUrl = normalizeCitationUrl(source.url)
    if (!normalizedUrl || seen.has(normalizedUrl)) return []
    seen.add(normalizedUrl)
    const domain = toHostname(new URL(normalizedUrl).hostname)
    return [
      {
        url: source.url,
        normalizedUrl,
        domain,
        title: source.title?.slice(0, 500),
        owned: isOwnedHost(domain, ownedDomains),
        position,
      },
    ]
  })
}

const citedArticle = (
  citation: { owned: boolean; normalizedUrl: string },
  articles: Array<{ id: string; slug: string; translations: Array<{ slug: string | null }> }>,
) => {
  if (!citation.owned) return null
  const slug = decodeURIComponent(new URL(citation.normalizedUrl).pathname.split('/').pop() ?? '').replace(/\.md$/, '')
  return articles.find(
    (article) => article.slug === slug || article.translations.some((translation) => translation.slug === slug),
  )?.id
}

const syncOpportunity = async (promptId: string, clientSiteId: string) => {
  const runs = await prisma.aiVisibilityRun.findMany({
    where: { promptId, clientSiteId, status: 'SUCCEEDED' },
    select: { id: true, citations: { select: { owned: true, domain: true } } },
    orderBy: { executedAt: 'desc' },
    take: SAMPLE_SIZE,
  })
  const sampleSize = runs.length
  const ownedHits = runs.filter((run) => run.citations.some((citation) => citation.owned)).length
  const externalHits = runs.filter((run) => run.citations.some((citation) => !citation.owned)).length
  const existing = await prisma.aiVisibilityOpportunity.findUnique({
    where: { clientSiteId_promptId: { clientSiteId, promptId } },
    select: { id: true, status: true },
  })

  if (ownedHits > 0) {
    if (existing?.status === 'OPEN')
      await prisma.aiVisibilityOpportunity.update({ where: { id: existing.id }, data: { status: 'RESOLVED' } })
    return
  }
  if (sampleSize < 2 || externalHits < 2) return

  const [prompt, hidden] = await Promise.all([
    prisma.aiVisibilityPrompt.findUniqueOrThrow({
      where: { id: promptId },
      select: { text: true, article: { select: { id: true, status: true } } },
    }),
    prisma.aiVisibilityDomain.findMany({ where: { clientSiteId, mark: 'HIDDEN' }, select: { domain: true } }),
  ])
  const article =
    prompt.article?.status === 'published'
      ? prompt.article
      : closestArticle(
          prompt.text,
          await prisma.article.findMany({
            where: { clientSiteId, status: 'published' },
            select: { id: true, title: true, excerpt: true },
            take: 250,
            orderBy: { publishedAt: 'desc' },
          }),
        )
  const now = new Date()
  const citedDomains = rankDomains(
    runs.flatMap((run) => run.citations.filter((citation) => !citation.owned).map((citation) => citation.domain)),
    new Set(hidden.map((row) => row.domain)),
  ).slice(0, 10)

  await prisma.aiVisibilityOpportunity.upsert({
    where: { clientSiteId_promptId: { clientSiteId, promptId } },
    create: {
      clientSiteId,
      promptId,
      articleId: article?.id,
      kind: article ? 'UPDATE_ARTICLE' : 'CREATE_ARTICLE',
      reason: 'NO_OWNED_CITATION',
      citedDomains,
      sampleSize,
      ownedHits,
      externalHits,
      firstSeenAt: now,
      lastSeenAt: now,
    },
    update: {
      articleId: article?.id,
      kind: article ? 'UPDATE_ARTICLE' : 'CREATE_ARTICLE',
      status: existing?.status === 'DISMISSED' ? 'DISMISSED' : 'OPEN',
      reason: 'NO_OWNED_CITATION',
      citedDomains,
      sampleSize,
      ownedHits,
      externalHits,
      lastSeenAt: now,
    },
  })
}

export const runVisibilityPrompt = async (promptId: string, actorId?: string) => {
  const configured = configuredVisibilityProviderRuns()
  if (!configured.length) return { status: 'skipped' as const, reason: 'no_configured_providers' as const }

  const claimed = await prisma.$transaction(async (tx) => {
    const locks = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(hashtext(${promptId})) AS locked
    `
    if (!locks[0]?.locked) return null

    await tx.aiVisibilityRun.updateMany({
      where: { promptId, status: 'RUNNING', executedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
      data: { status: 'FAILED', error: 'Visibility check timed out before completion' },
    })

    const prompt = await tx.aiVisibilityPrompt.findUnique({
      where: { id: promptId },
      include: {
        clientSite: {
          select: { id: true, name: true, domain: true, websiteUrl: true, focus: true, audience: true, plan: true },
        },
      },
    })
    if (!prompt?.active) return null
    const engines = visibilityPlan(prompt.clientSite.plan)?.providers
    const providers = engines ? configured.filter((provider) => engines.includes(provider.provider)) : configured
    if (!providers.length) return null
    const running = await tx.aiVisibilityRun.findFirst({
      where: { promptId, status: 'RUNNING', executedAt: { gte: new Date(Date.now() - 10 * 60_000) } },
      select: { id: true },
    })
    if (running) return null
    const runs = await Promise.all(
      providers.map(async (provider) => {
        const run = await tx.aiVisibilityRun.create({
          data: { promptId, clientSiteId: prompt.clientSiteId, provider: provider.provider, model: provider.model },
          select: { id: true },
        })
        return { ...provider, runId: run.id }
      }),
    )
    await tx.aiVisibilityPrompt.update({ where: { id: promptId }, data: { lastRunAt: new Date() } })
    return { prompt, runs }
  })

  if (!claimed) return { status: 'skipped' as const, reason: 'inactive_or_running' }
  const { prompt, runs } = claimed
  const articles = await prisma.article.findMany({
    where: { clientSiteId: prompt.clientSiteId, status: 'published' },
    select: { id: true, slug: true, translations: { select: { slug: true }, where: { status: 'PUBLISHED' } } },
  })
  // A blog on blog.shop.cz does not cover shop.cz, so the company website counts as the tenant's own.
  // A "website" that is a profile on a shared platform (facebook.com/…) does not make the platform theirs.
  const blogHost = toHostname(prompt.clientSite.domain)
  const shopDomains = (
    prompt.clientSite.websiteUrl ? [urlHost(prompt.clientSite.websiteUrl)] : await shopHosts(prompt.clientSiteId)
  ).filter((host): host is string => !!host && !isReferenceDomain(host))
  const ownedDomains = [...new Set([blogHost, ...shopDomains])]
  // The label before the suffix: the first one of shop.kava.cz is "shop", which every shopping answer contains.
  const aliases = [
    prompt.clientSite.name,
    blogHost.split('.')[0] ?? '',
    ...shopDomains.map((host) => host.split('.').at(-2) ?? '').filter((label) => label.length >= 4),
  ]

  const outcomes = await Promise.all(
    runs.map(async ({ runId, ...provider }) => {
      try {
        const result = await withAiAllowance(prompt.clientSiteId, 'VISIBILITY', () =>
          withAiSpend(prompt.clientSiteId, () => runVisibilityProvider(provider, prompt.text, prompt.clientSiteId)),
        )
        const rows = citationRows(result.sources, ownedDomains)
        const products = await citedProducts(prompt.clientSiteId, rows)
        await prisma.$transaction(async (tx) => {
          await tx.aiVisibilityRun.update({
            where: { id: runId },
            data: {
              status: 'SUCCEEDED',
              searchedWeb: result.searchedWeb,
              brandMentioned: mentionsBrand(result.text, aliases),
              responseText: result.text,
              citationCount: rows.length,
              usage: toDatabaseJson(result.usage),
            },
          })
          if (rows.length)
            await tx.aiCitation.createMany({
              data: rows.map((citation) => ({
                ...citation,
                clientSiteId: prompt.clientSiteId,
                runId,
                articleId: citedArticle(citation, articles),
                productName: products.get(citation.normalizedUrl),
              })),
              skipDuplicates: true,
            })
        })
        await logger.info('ai visibility provider completed', {
          source: 'ai-visibility',
          clientSiteId: prompt.clientSiteId,
          promptId,
          runId,
          provider: result.provider,
          model: result.model,
          citations: rows.length,
          ownedCitations: rows.filter((row) => row.owned).length,
          searchedWeb: result.searchedWeb,
        })
        return {
          status: 'succeeded' as const,
          runId,
          provider: result.provider,
          model: result.model,
          citations: rows.length,
          searchedWeb: result.searchedWeb,
          totalTokens: result.totalTokens,
        }
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000)
        await prisma.aiVisibilityRun.update({ where: { id: runId }, data: { status: 'FAILED', error: message } })
        await logger.error('ai visibility provider failed', {
          source: 'ai-visibility',
          clientSiteId: prompt.clientSiteId,
          promptId,
          runId,
          provider: provider.provider,
          model: provider.model,
          error: message,
        })
        await logAction({
          action: 'AI_VISIBILITY_FAILED',
          userId: actorId,
          clientSiteId: prompt.clientSiteId,
          metadata: { promptId, runId, provider: provider.provider, model: provider.model, error: message },
        }).catch(() => undefined)
        return { status: 'failed' as const, runId, provider: provider.provider, model: provider.model, error: message }
      }
    }),
  )

  const succeeded = outcomes.filter((outcome) => outcome.status === 'succeeded')
  if (!succeeded.length) {
    return {
      status: 'failed' as const,
      runId: outcomes[0]?.runId,
      runIds: outcomes.map((outcome) => outcome.runId),
      error: outcomes.map((outcome) => ('error' in outcome ? `${outcome.provider}: ${outcome.error}` : '')).join('; '),
      providers: outcomes,
    }
  }

  await recordAiUsage(
    prompt.clientSiteId,
    succeeded.reduce((sum, outcome) => sum + outcome.totalTokens, 0),
    'AI_VISIBILITY_CHECKED',
    {
      promptId,
      runIds: outcomes.map((outcome) => outcome.runId),
      providers: outcomes.map((outcome) => ({
        provider: outcome.provider,
        model: outcome.model,
        status: outcome.status,
        ...('citations' in outcome ? { citations: outcome.citations, searchedWeb: outcome.searchedWeb } : {}),
      })),
    },
    undefined,
    actorId,
  )
  await syncOpportunity(promptId, prompt.clientSite.id).catch((error) =>
    logger.error('ai visibility opportunity sync failed', {
      source: 'ai-visibility',
      clientSiteId: prompt.clientSite.id,
      promptId,
      runIds: outcomes.map((outcome) => outcome.runId),
      error: error instanceof Error ? error.message : String(error),
    }),
  )
  await logger.info('ai visibility prompt completed', {
    source: 'ai-visibility',
    clientSiteId: prompt.clientSite.id,
    promptId,
    succeeded: succeeded.length,
    failed: outcomes.length - succeeded.length,
    providers: outcomes.map((outcome) => outcome.provider),
  })
  return {
    status: 'succeeded' as const,
    runId: succeeded[0]!.runId,
    runIds: outcomes.map((outcome) => outcome.runId),
    providers: outcomes,
  }
}
