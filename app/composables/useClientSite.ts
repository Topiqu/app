export interface ClientSiteStatus {
  id: string
  name: string
  description: string | null
  logoUrl: string | null
  language: Language
  translationLanguages: Language[]
  domain: string
  domainVerified: boolean
  pendingDomain: string | null
  plan: string
  activeFeatures: string[]
  articleQuality: ArticleQuality
  articleWallet: {
    available: number
    reserved: number
    balance: number
    grants: { id: string; remaining: number; expiresAt: string | null; periodEnd: string | null; source: string }[]
    /** An agency blog's own credits from before it joined, spent before the pool. */
    own?: number
  } | null
  /** Available article credits; retained under the original API field name. */
  articlesRemaining: number | null
  knowledgeSources: number
  setup: SiteSetupStatus
  websiteUrl: string | null
  tagline: string | null
  createdAt: string
  firstPaidAt: string | null
  /** An agency pays for this blog; its own Stripe offers do not apply. */
  agencyBilled: boolean
  /** Articles are written only from the knowledge base, without web research. */
  knowledgeOnly: boolean
  trial: {
    state: TrialState
    endsAt: string | null
    daysLeft: number
    /** Onboarding skipped the trial because this inbox already owns a site. */
    repeatInbox: boolean
  }
  focus: string | null
  audience: string | null
  aiToneOfVoice: string | null
  theme: PublicClientSite['theme']
  typographyPreset: PublicClientSite['typographyPreset']
  accentColor: PublicClientSite['accentColor']
  brandGradient: PublicClientSite['brandGradient']
  headingFontUrl: PublicClientSite['headingFontUrl']
  bodyFontUrl: PublicClientSite['bodyFontUrl']
  discloseAiContent: boolean
  publishToWeb: boolean
  aiUser: { username: string; bio: string | null; avatarUrl: string | null } | null
  hasActiveSubscription: boolean
  billingProvider: 'STRIPE' | 'SHOPIFY'
}

const ROOT_DOMAINS = ['topiqu.com', 'app.topiqu.com', '127.0.0.1']

/**
 * Platform hosts resolve a tenant only inside the widget preview, using the same public site endpoint.
 * A tenant domain ignores the preview query: it must never render another tenant's chrome.
 */
export const resolveTenantHostname = (
  host: string,
  query: { widgetPreview?: unknown; widgetPreviewSite?: unknown },
) => {
  const requestHostname = host.split(':')[0]?.replace(/^www\./, '') ?? ''
  const previewSite =
    typeof query.widgetPreviewSite === 'string' ? normalizeDomain(query.widgetPreviewSite).replace(/^www\./, '') : null
  const previewHostname =
    ROOT_DOMAINS.includes(requestHostname) && query.widgetPreview === '1' && previewSite && isValidDomain(previewSite)
      ? previewSite
      : null
  const hostname = previewHostname ?? requestHostname
  return ROOT_DOMAINS.includes(hostname) ? null : hostname
}

const tenantHostname = () => resolveTenantHostname(useRequestURL().hostname ?? '', useRoute().query)

const clientSiteKey = (hostname: string) => `clientsite-${hostname}`

const fetchClientSite = async () => {
  const hostname = tenantHostname()
  if (!hostname) return null

  return await useAsyncData(
    clientSiteKey(hostname),
    () =>
      $fetch<PublicClientSite, '/api/clients/slug/:slug'>(
        `/api/clients/slug/${encodeURIComponent(hostname)}` as '/api/clients/slug/:slug',
      ),
    {
      // refreshNuxtData dispatches refresh:hook; both explicit refresh paths must bypass the payload.
      getCachedData: (key, nuxtApp, ctx) =>
        ctx.cause === 'refresh:manual' || ctx.cause === 'refresh:hook'
          ? undefined
          : (nuxtApp.payload.data[key] ?? nuxtApp.static.data[key]),
    },
  )
}

export const useClientSite = async () => (await fetchClientSite())?.data.value ?? null

/** The same entry read as a ref, for surfaces that must follow a settings save without a reload. */
export const useLiveClientSite = async () => (await fetchClientSite())?.data ?? shallowRef(null)

export const refreshClientSite = async () => {
  const hostname = tenantHostname()
  if (hostname) await refreshNuxtData(clientSiteKey(hostname))
}

export const useClientSiteStatus = () => {
  const requestFetch = useRequestFetch()

  return useAsyncData('clientsite-status', () => requestFetch<ClientSiteStatus | null>('/api/clients/status'), {
    // Persistent shell and routed pages share this snapshot. Explicit invalidation still fetches fresh data.
    getCachedData: (key, nuxtApp, ctx) => (ctx.cause === 'initial' ? nuxtApp.payload.data[key] : undefined),
  })
}

/** Refreshes the shared status ref used by the editor, navigation and article balance surfaces. */
export const refreshClientSiteStatus = () => refreshNuxtData('clientsite-status')

/** Replaces the shared shallow status value so every mounted balance surface reacts immediately. */
export const patchClientSiteArticleWallet = (patch: { available: number; reserved?: number; balance?: number }) => {
  const status = useNuxtData<ClientSiteStatus | null>('clientsite-status')
  if (!status.data.value?.articleWallet) return
  status.data.value = {
    ...status.data.value,
    articlesRemaining: patch.available,
    articleWallet: {
      ...status.data.value.articleWallet,
      available: patch.available,
      reserved: patch.reserved ?? status.data.value.articleWallet.reserved,
      balance: patch.balance ?? status.data.value.articleWallet.balance,
    },
  }
}

/** Stop can close the response before the server settles its reservation. Refresh until that
 * reservation disappears instead of freezing ClientVersion on the first, racing response. */
export const refreshClientSiteStatusAfterStop = async (reservedBefore: number) => {
  for (let attempt = 0; attempt < 12; attempt++) {
    await refreshClientSiteStatus()
    const status = useNuxtData<ClientSiteStatus | null>('clientsite-status').data.value
    if (!status?.articleWallet || status.articleWallet.reserved <= reservedBefore) return
    await new Promise((resolve) => setTimeout(resolve, 250 * Math.min(attempt + 1, 4)))
  }
}
