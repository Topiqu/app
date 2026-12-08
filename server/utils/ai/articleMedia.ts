import type { Language } from '~~/generated/zenstack/models'

import * as cheerio from 'cheerio'
import { unwrapContentSlots } from '~~/shared/utils/contentSlots'
import { isAiAllowanceError } from '~~/shared/utils/aiAllowanceError'

import { normalizeBodyBlocks } from './bodyBlocks'

type FinalizeImage = { slot: number; html: string }
// What a found picture is judged against: the picture wanted there and the text it sits in.
type ImageNeed = { wanted: string; context: string }

const IMAGE_MARKER = /\[\[\s*IMAGE\s*(\d+)\s*\]\]/gi
// Enough of a block to tell it apart; whitespace is dropped because HTML and the editor space lists differently.
const ANCHOR_LENGTH = 80
const anchorText = (text: string) =>
  text
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/\s+/g, '')
    .slice(0, ANCHOR_LENGTH)

/** The top-level block each image marker sits in or follows (`null`: the article start), so the editor can fill a gap in place. */
export const imageSlotAnchors = (content: string) => {
  const $ = cheerio.load(unwrapContentSlots(content), null, false)
  const anchors = new Map<number, string | null>()
  let previous: string | null = null
  for (const node of $.root().contents().toArray()) {
    const text = $(node).text()
    const own = anchorText(text)
    for (const [, slot] of text.matchAll(IMAGE_MARKER)) anchors.set(Number(slot), own || previous)
    if (own) previous = own
  }
  return anchors
}

// Library pictures looked at per search; past that the slot falls back as if nothing matched.
const IMAGE_CHECKS = 3

// Openverse labels `CC0` and `Public Domain Mark`, Commons `Public domain` or `PD-…`; none needs an author.
const PUBLIC_DOMAIN_LICENSE = /^(cc0|public domain|pd\b)/i

/** Only a CC licence counts as Creative Commons; anything unrecognised needs a person to confirm it. */
export const stockOrigin = (license?: string) => {
  const name = license?.trim() ?? ''
  if (PUBLIC_DOMAIN_LICENSE.test(name)) return 'PUBLIC_DOMAIN' as const
  // A tenant blog is commercial use, which NC licences forbid.
  return /^cc[\s-]/i.test(name) && !/\bnc\b/i.test(name) ? ('CREATIVE_COMMONS' as const) : ('EXTERNAL' as const)
}

/** The rights fields a found image registers with; the candidate filter judges the same record. */
const creditAsset = (credit?: ImageCredit, publisher = false) => {
  const origin = publisher ? ('PUBLISHER' as const) : stockOrigin(credit?.license)
  return {
    origin,
    sourceUrl: credit?.sourceUrl,
    author: credit?.author,
    license: credit?.license,
    licenseUrl: credit?.licenseUrl,
    attribution: credit ? [credit.author, credit.license, credit.source].filter(Boolean).join(' · ') : null,
    attributionRequired: origin === 'CREATIVE_COMMONS',
  }
}

const illustrationPrompt = (subject: string) =>
  `Atmospheric editorial illustration evoking ${subject}. No people, faces, logos, text or depiction of a specific real event.`
// Keywords alone drew one scene for every slot of an article; the caption says what this picture is about.
const slotPrompt = ({ query, caption }: { query: string; caption?: string }) =>
  caption?.trim() ? `${query}. ${caption.trim()}` : query
// Even as context, the title drew the same scene for every cover of a blog on one topic; a subject replaces it.
const coverPrompt = (query: string, title: string, subject?: string) =>
  subject?.trim()
    ? slotPrompt({ query, caption: subject })
    : `${query}. Context only, not the subject: an article titled "${title}".`
export type FinalizeCallbacks = {
  audit?: import('../articleGenerationAudit').ArticleGenerationAudit
  onImage?: (image: FinalizeImage) => void
  onMedia?: (progress: ArticleMediaProgress) => void
  abortSignal?: AbortSignal
  allowGeneratedImages?: boolean
  officialMediaPages?: readonly string[]
  /** The publisher's own knowledge pages; their images are its media, so their rights are clear. */
  publisherMediaPages?: readonly string[]
  /** Canonical post URLs from the research brief; an [[XPOST]] slot may embed only these. */
  xPostUrls?: readonly string[]
  clientSiteId?: string
  /** Set when the article publishes without a human, so no one could confirm an image's rights. */
  requireClearRights?: boolean
  /** An invented story's scenes were never photographed, so a missed photo slot may become an illustration. */
  illustrative?: boolean
  /** What a reader should see on the cover, in plain words; it is to the cover what a caption is to a slot. */
  coverSubject?: string
}

/** Falls back to English wording rather than dropping the disclosure when a key is missing. */
const captionLabels = async (language: Language): Promise<CaptionLabels> => {
  const t = await getServerTranslator(language)

  return {
    illustration: t('articles.image.illustration') || 'Illustrative image',
    ai: t('articles.image.ai') || 'Illustrative image (AI)',
    photoBy: t('articles.image.photoBy') || 'Photo: {author}',
    illustrationBy: t('articles.image.illustrationBy') || 'Illustrative photo: {author}',
  }
}

export const finalizeArticle = async (
  object: ArticleObject,
  language: Language = 'en',
  callbacks: FinalizeCallbacks = {},
) => {
  const {
    onImage,
    onMedia,
    abortSignal,
    allowGeneratedImages = false,
    officialMediaPages = [],
    publisherMediaPages = [],
    xPostUrls = [],
    clientSiteId,
    requireClearRights = false,
    illustrative = false,
    coverSubject,
    audit,
  } = callbacks
  // Fetched alongside the images; a deleted or private post simply drops its slot.
  const xPostsPending = Promise.all(
    (object.xPosts ?? []).map(async ({ url }, idx) => {
      const canonical = parseXPostUrl(url)?.url
      if (!canonical || !xPostUrls.includes(canonical)) return []
      const post = await fetchXPost(canonical, language).catch(() => null)
      return post ? [{ slot: idx + 1, html: xPostHtml(post) }] : []
    }),
  )
  const generateImageOptions = {
    clientSiteId,
    outputDir: 'article-images',
    filenamePrefix: 'article',
  }

  // A failed image must never cost the author the whole article, so every generation is
  // best-effort: report and carry on with one image fewer. Reported rather than logged because
  // swallowing it here is exactly what makes "the images did not appear" undiagnosable — nothing
  // downstream throws, so this is the only place the cause exists.
  const tryGenerateImage = async (prompt: string, opts?: { filenameSuffix?: string }) => {
    if (!allowGeneratedImages) return null
    try {
      const { url, width, height, storageKey, mimeType, sizeBytes, contentHash } = await auditArticleStep(
        audit,
        'image_generation',
        () => generateImage(prompt, { ...generateImageOptions, ...opts, abortSignal }),
        () => ({}),
        { slot: opts?.filenameSuffix ?? 'cover' },
      )
      return { url, width, height, storageKey, mimeType, sizeBytes, contentHash }
    } catch (error) {
      if (isAiAllowanceError(error)) throw error
      await reportCaughtError('Article image generation failed', error, { prompt })
      return null
    }
  }

  const acceptImage = createImageSelection(clientSiteId ? await usedLibraryImageUrls(clientSiteId) : [])
  // Store media is uploaded by the publisher for promotion, whichever provider found it. Official pages are
  // re-hosted on our CDN, so the original address survives only as the credit's source and the page as its author URL.
  const ownPages = new Set(publisherMediaPages)
  const publisherMedia = (image: Pick<ArticleImage, 'url' | 'credit'>) =>
    [image.url, image.credit?.sourceUrl].some((url) => !!url && !!storeMediaSource(url)) ||
    (!!image.credit?.authorUrl && ownPages.has(image.credit.authorUrl))
  const rightsClear = (asset: Partial<MediaAssetRecord>, url: string) =>
    !mediaRightsIssues({ key: url, placement: 'body', url }, asset as MediaAssetRecord).some(
      (issue) => issue.severity === 'warning',
    )
  const registerMedia = async (
    image: ArticleImage,
    searchHint?: string,
  ): Promise<ArticleImage & { mediaId?: string; rightsClear: boolean }> => {
    if (!clientSiteId) return { ...image, rightsClear: true }
    const asset = await registerMediaAsset({
      clientSiteId,
      url: image.url,
      deliveryUrl: image.url,
      storageKey: image.storageKey,
      name: searchHint,
      defaultAltText: image.alt,
      mimeType: image.mimeType,
      sizeBytes: image.sizeBytes,
      contentHash: image.contentHash,
      ...creditAsset(image.credit, image.kind !== 'ai' && publisherMedia(image)),
      ...(image.kind === 'ai' && { origin: 'TOPIQU_AI' as const }),
      width: image.width,
      height: image.height,
      metadataSignals: image.kind === 'ai' && searchHint ? { generationPrompt: searchHint } : undefined,
    })
    // The same rule the publish gate applies, on the asset as registered (a reused one may be confirmed).
    return { ...image, mediaId: asset.id, rightsClear: rightsClear(asset as MediaAssetRecord, image.url) }
  }
  // Loaded apart so the publisher's pages never use up the research pages' cap; ties rank its own first.
  const [ownImages, researchImages] = await Promise.all([
    // Six, not four: a shop's product pages, where its photos are, often rank behind its blog posts.
    loadPressImages([...publisherMediaPages], 6),
    loadPressImages(officialMediaPages.filter((page) => !ownPages.has(page))),
  ])
  const officialImages = [
    ...ownImages,
    ...researchImages,
    ...(object.videos ?? []).flatMap((video) => {
      const thumbnail = youtubeThumbnailImage(video.url, video.caption)
      return thumbnail ? [thumbnail] : []
    }),
  ]
  const officialImageCache = new Map<string, Promise<StockImage | null>>()
  // The products on the publisher's own pages: an archive picture of one is another maker's, even for a picture
  // the writer did not mark `ownProduct`.
  const ownProducts =
    [...new Set(ownImages.flatMap((image) => (image.product ? [image.product] : [])))].slice(0, 5).join('; ') ||
    undefined
  const storeSearches = [createSteamImageSearch(), createAppStoreImageSearch()]
  // Nobody confirms rights before an auto-publish, so a candidate that would need it is skipped
  // in favour of the next real one; AI stays the last resort.
  const clearCandidate = (image: StockImage) =>
    rightsClear({ ...creditAsset(image.credit, publisherMedia(image)), rightsConfirmedAt: null }, image.url)
  const plainText = object.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const coverNeed = (query: string): ImageNeed => ({
    wanted: coverSubject?.trim() || query,
    context: `${object.perex}\n${plainText.slice(0, 2600)}`,
  })
  // The paragraphs a body picture sits between tell more about what fits there than the article start.
  const slotNeed = ({ query, caption }: ArticleObject['images'][number], slot: number): ImageNeed => {
    const at = plainText.search(new RegExp(`\\[\\[\\s*IMAGE\\s*${slot}\\s*\\]\\]`, 'i'))
    return {
      wanted: caption?.trim() || query,
      context: at < 0 ? plainText.slice(0, 2600) : plainText.slice(Math.max(0, at - 1500), at + 1000),
    }
  }
  // The publisher's own photo of its own product: looked at, not matched by words, since a shop describes
  // its photos in its own language. A body slot takes the first that fits. The cover looks at the product
  // in use before the packshots the cards below already show, and takes the best fit of those looked at.
  const findOwnProductImage = async (
    query: string,
    type: ArticleObject['images'][number]['type'],
    need: ImageNeed,
    clearOnly: boolean,
    cover = false,
  ): Promise<{ image: StockImage; kind: ImageKind; source: ArticleMediaSource } | null> => {
    let checks = 0
    let alt: string | undefined
    let best: { image: StockImage; fit: number; alt?: string } | undefined
    const exact = await findOwnImage(
      ownImages,
      query,
      async (candidate) => {
        if ((clearOnly && !clearCandidate(candidate)) || acceptImage.taken(candidate) || checks >= IMAGE_CHECKS)
          return false
        checks += 1
        const verdict = await auditArticleStep(
          audit,
          'image_check',
          () =>
            imageDepicts(candidate, { title: object.title, query, type, language, own: true, ...need }, abortSignal),
          (result) => ({ ...result }),
          { query, sourceUrl: candidate.credit?.sourceUrl ?? candidate.url },
        )
        if (!verdict.depicts) return false
        const fit = verdict.fit ?? 0
        if (cover && fit < 5) {
          if (!best || fit > best.fit) best = { image: candidate, fit, alt: verdict.alt }
          return false
        }
        if (!acceptImage(candidate)) return false
        alt = verdict.alt
        return true
      },
      officialImageCache,
      cover,
    )
    const image = exact ?? (best && acceptImage(best.image) ? best.image : null)
    if (!image) return null
    return { image: { ...image, alt: (exact ? alt : best?.alt) || image.alt }, kind: 'photo', source: 'official' }
  }
  const findExistingImage = async (
    query: string,
    type: ArticleObject['images'][number]['type'],
    need: ImageNeed,
    clearOnly = requireClearRights,
    broader = false,
    avoid = ownProducts,
  ): Promise<{ image: StockImage; kind: ImageKind; source: ArticleMediaSource } | null> => {
    const clear = clearOnly ? clearCandidate : undefined
    // `acceptImage` records the pick, so it runs only once the candidate passed every other check.
    const pick = (image: StockImage) => (!clear || clear(image)) && acceptImage(image)
    // Official pages come from the subject's own publisher. Store and library hits only matched words in a
    // title or description (a "Heat Pump" app prefixes any heat pump query), so each one is looked at first.
    let checks = 0
    const alts = new WeakMap<StockImage, string>()
    const described = (image: StockImage) => ({ ...image, alt: alts.get(image) ?? image.alt })
    const depicts = (subject: string, intent: typeof type) => async (image: StockImage) => {
      if (checks >= IMAGE_CHECKS) return false
      checks += 1
      const verdict = await auditArticleStep(
        audit,
        'image_check',
        () =>
          imageDepicts(
            image,
            { title: object.title, query: subject, type: intent, language, avoid, ...need },
            abortSignal,
          ),
        (result) => ({ ...result }),
        { query: subject, sourceUrl: image.credit?.sourceUrl ?? image.url },
      )
      if (verdict.depicts && verdict.alt) alts.set(image, verdict.alt)
      return verdict.depicts
    }
    const shows = (subject: string, intent: typeof type) => async (image: StockImage) =>
      (!clear || clear(image)) && !acceptImage.taken(image) && (await depicts(subject, intent)(image))
    if (!broader) {
      const official = await findPressImage(officialImages, query, pick, officialImageCache)
      if (official) return { image: official, kind: 'illustration', source: 'official' }
      for (const search of storeSearches) {
        const screenshot = await search(query, pick)
        if (screenshot && (await depicts(query, type)(screenshot)))
          return { image: described(screenshot), kind: 'illustration', source: 'screenshot' }
      }
    }
    // A broader subject is searched where photos are, and judged as any fitting picture of that kind.
    const hit = await findStockImage(broader ? 'photo' : type, query, undefined, shows(query, broader ? 'stock' : type))
    if (hit && acceptImage(hit.image)) return { ...hit, image: described(hit.image), source: 'library' }
    // A named subject has real photos even when the scene the writer described does not; that beats
    // an AI illustration of any intent.
    const subject = photoSubjectQuery(query)
    if (subject) {
      const portrait = await findStockImage('photo', subject, undefined, shows(subject, 'photo'))
      if (portrait && acceptImage(portrait.image))
        return { ...portrait, image: described(portrait.image), kind: 'illustration', source: 'library' }
    }
    return null
  }
  // A broader subject is a real photo of something else, so it is credited as illustrative. It is searched in
  // archives only (a generic name like "heat pump" is also some app's title) and still judged by what is wanted
  // there, or "heat pump" passes an industrial plant for a garden unit.
  const findExistingOrBroader = async (
    query: string,
    broaderQuery: string | undefined,
    type: ArticleObject['images'][number]['type'],
    need: ImageNeed,
    clearOnly = requireClearRights,
    ownProduct = false,
    cover = false,
  ) => {
    const broader = broaderQuery?.trim()
    // Any other picture of the publisher's own product shows another maker's: its own photo, else a scene without it.
    if (ownProduct) {
      const own = await findOwnProductImage(query, type, need, clearOnly, cover)
      if (own || !broader || broader === query) return own
      const avoid = [query, ownProducts].filter(Boolean).join('; ')
      const scene = await findExistingImage(broader, type, need, clearOnly, true, avoid)
      return scene && { ...scene, kind: 'illustration' as const }
    }
    const exact = await findExistingImage(query, type, need, clearOnly)
    const related =
      exact || !broader || broader === query ? null : await findExistingImage(broader, type, need, clearOnly, true)
    return exact ?? (related && { ...related, kind: 'illustration' as const })
  }
  let articleImageUrl = ''
  let articleImageCredit: CoverCredit | null = null
  let articleCoverMediaId: string | null = null
  const mediaTotal = 1 + object.images.length
  let mediaCompleted = 0
  let mediaFound = 0
  let coverSource: ArticleMediaSource | null | undefined
  const slotSources: (ArticleMediaSource | null | undefined)[] = object.images.map(() => undefined)
  const slotUrls: (string | null | undefined)[] = object.images.map(() => undefined)
  const reportMedia = (stage: ArticleMediaProgress['stage'], gaps?: ArticleMediaGap[]) =>
    onMedia?.({
      stage,
      completed: mediaCompleted,
      total: mediaTotal,
      found: mediaFound,
      cover: coverSource,
      slots: [...slotSources],
      coverUrl: coverSource === undefined ? undefined : articleImageUrl || null,
      slotUrls: [...slotUrls],
      ...(gaps && { gaps }),
    })
  reportMedia('cover')
  if (object.coverImage) {
    const { query, broaderQuery, type, ownProduct = false } = object.coverImage
    const broader = broaderQuery?.trim()
    const findCover = (clearOnly: boolean) =>
      findExistingOrBroader(query, broader, type, coverNeed(query), clearOnly, ownProduct, true)
    let hit = await findCover(requireClearRights)
    // An article without a cover goes unread, so the cover alone falls back to a labelled AI
    // illustration even for a photo subject — one that shows no person, logo, text or real event.
    // A drawn product would be an invented one, so the publisher's own product gets at most its scene.
    const aiPrompt = ownProduct
      ? broader && broader !== query
        ? illustrationPrompt(broader)
        : null
      : type === 'photo'
        ? illustrationPrompt(broader || query)
        : coverPrompt(query, object.title, coverSubject)
    const generated = hit || !aiPrompt ? null : await tryGenerateImage(aiPrompt)
    // With no illustration either, a real cover that needs confirming still beats none; the article waits.
    if (!hit && !generated && requireClearRights) hit = await findCover(false)
    articleImageUrl = hit?.image.url ?? generated?.url ?? ''
    if (articleImageUrl) {
      articleImageCredit = hit ? { kind: hit.kind, credit: hit.image.credit } : { kind: 'ai' }
      const registered = await registerMedia(
        hit ? { ...hit.image, kind: hit.kind } : { ...generated!, kind: 'ai' as const },
        query,
      )
      articleCoverMediaId = registered.mediaId ?? null
      if (generated) acceptImage({ url: articleImageUrl })
    }
    coverSource = hit?.source ?? (generated ? 'ai' : null)
  } else coverSource = null
  mediaCompleted += 1
  if (articleImageUrl) mediaFound += 1
  reportMedia(object.images.length ? 'content' : 'complete')

  const labels = await captionLabels(language)

  /** Missing photos may fall back to labelled AI illustrations when enabled. */
  const resolveImage = async (
    instruction: ArticleObject['images'][number],
    idx: number,
  ): Promise<{ image: ArticleImage; source: ArticleMediaSource; evoked?: boolean } | null> => {
    const hit = await findExistingOrBroader(
      instruction.query,
      instruction.broaderQuery,
      instruction.type,
      slotNeed(instruction, idx + 1),
      requireClearRights,
      instruction.ownProduct,
    )
    if (hit)
      return {
        source: hit.source,
        image: {
          url: hit.image.url,
          kind: hit.kind,
          width: hit.image.width,
          height: hit.image.height,
          alt: hit.image.alt,
          credit: hit.image.credit,
        },
      }

    // A body slot of the publisher's own product stays empty rather than show a drawn one.
    const prompt = instruction.ownProduct
      ? null
      : instruction.type !== 'photo'
        ? slotPrompt(instruction)
        : illustrative
          ? illustrationPrompt(instruction.query)
          : null
    const generated = prompt ? await tryGenerateImage(prompt, { filenameSuffix: idx.toString() }) : null

    return generated && acceptImage(generated)
      ? // Drawn in place of a photo that was not found: an atmosphere without people, not what the caption names.
        { source: 'ai', image: { ...generated, kind: 'ai' }, evoked: instruction.type === 'photo' }
      : null
  }

  const settledImages = await Promise.all(
    object.images.map(async (img, idx) => {
      const resolved = await resolveImage(img, idx).finally(() => {
        mediaCompleted += 1
      })
      slotSources[idx] = resolved?.source ?? null
      if (!resolved) {
        slotUrls[idx] = null
        reportMedia('content')
        return null
      }

      let registered = await registerMedia(resolved.image, img.query)
      // Inline images are optional: an auto-published article replaces or drops one it cannot clear.
      if (requireClearRights && !registered.rightsClear) {
        const generated =
          img.type === 'photo' || img.ownProduct
            ? null
            : await tryGenerateImage(slotPrompt(img), { filenameSuffix: idx.toString() })
        if (!generated || !acceptImage(generated)) {
          slotSources[idx] = null
          slotUrls[idx] = null
          reportMedia('content')
          return null
        }
        registered = await registerMedia({ ...generated, kind: 'ai' }, img.query)
        slotSources[idx] = 'ai'
      }
      const image = {
        slot: idx + 1,
        // A requested caption describes the desired asset, not the one a search retrieved, so it
        // would turn an image-search instruction into a hallucinated claim; provider metadata stays.
        // A generated picture was made from this instruction, so its caption is a faithful alt text. One drawn
        // in place of a missing photo is not: "X in the parliament in 2024" stood under a drawing without X.
        html: buildImageHtml(registered, registered.kind === 'ai' && !resolved.evoked ? img.caption : '', labels),
        resolved: registered,
      }
      mediaFound += 1
      slotUrls[idx] = registered.url
      onImage?.(image)
      reportMedia('content')

      return image
    }),
  )

  // Slots are filled in place on the input object, so the edits below stay one synchronous run.
  const xPosts = (await xPostsPending).flat()
  const generatedImages = settledImages.filter((image) => image !== null).map(({ slot, html }) => ({ slot, html }))

  mediaCompleted = mediaTotal
  const anchors = imageSlotAnchors(object.content)
  reportMedia(
    'complete',
    object.images.flatMap(({ query }, idx) =>
      slotSources[idx] === null ? [{ slot: idx + 1, query, after: anchors.get(idx + 1) ?? null }] : [],
    ),
  )

  object.content = normalizeBodyBlocks(
    dropBlankLines(dropAuthoredImages(dropYoutubeLinkParagraphs(stripUntrustedIframes(object.content)))),
  )
  object.content = applyContentSlots(object.content, 'IMAGE', generatedImages)

  const polls = (object.polls ?? []).map((poll, idx) => {
    const pollId = crypto.randomUUID()
    const options = escapeHtml(JSON.stringify(poll.options.map((label: string) => ({ label }))))
    return {
      slot: idx + 1,
      html: `<div data-type="poll" data-id="${pollId}" data-question="${escapeHtml(poll.question)}" data-options="${options}"></div>`,
    }
  })
  object.content = applyContentSlots(object.content, 'POLL', polls)

  // Ids come from `syncArticlePolls` on save, as for polls. A question whose answer index misses its options
  // is dropped, and so is a quiz left without questions.
  const quizzes = (object.quizzes ?? []).flatMap((quiz, idx) => {
    const questions = quiz.questions.flatMap(({ question, options, correct, explanation }) =>
      correct < options.length
        ? [
            {
              question,
              options: options.map((label, i) => ({ label, ...(i === correct && { correct: true }) })),
              explanation,
            },
          ]
        : [],
    )
    if (!questions.length) return []
    const title = quiz.title.trim()
    return [
      {
        slot: idx + 1,
        html:
          `<div data-type="quiz"${title ? ` data-title="${escapeHtml(title)}"` : ''}` +
          ` data-questions="${escapeHtml(quizQuestionsAttr(questions))}"></div>`,
      },
    ]
  })
  object.content = applyContentSlots(object.content, 'QUIZ', quizzes)

  const videos = (object.videos ?? []).flatMap((video, idx) => {
    const src = youtubeEmbedUrl(video.url)
    if (!src) return []
    const caption = escapeHtml(video.caption)
    return [
      {
        slot: idx + 1,
        html: `<figure class="article-video"><div data-youtube-video><iframe class="youtube-video" src="${src}" title="${caption}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div><figcaption>${caption}</figcaption></figure>`,
      },
    ]
  })
  object.content = applyContentSlots(object.content, 'VIDEO', videos)
  object.content = applyContentSlots(object.content, 'XPOST', xPosts)

  return { ...object, articleImageUrl, articleImageCredit, articleCoverMediaId }
}
