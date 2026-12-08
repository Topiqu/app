import type { Language } from '~~/generated/zenstack/models'

import { generateText, Output, streamText } from 'ai'
import { isAiAllowanceError } from '~~/shared/utils/aiAllowanceError'

import { slotCounts } from './draftCut'
import { proofreadArticle } from './proofread'
import { repairArticleHtml } from './articleHtml'
import { articleEditorId } from './modelRegistry'
import { answerOpenPointsPrompt, openAssignmentPoints } from './assignmentCoverage'
import { applyModules, buildModulePrompt, dropLongAnswer, missingModules, moduleSchema } from './articleModules'

export const generateArticle = async (
  clientSiteId: string,
  prompt: string,
  opts?: {
    research?: ResearchOption
    format?: ArticleFormat
    variant?: ArticleStructureVariant | null
    modules?: readonly ArticleModule[]
    researchDepth?: ResearchDepth
    fallbackWithoutResearch?: boolean
    allowGeneratedImages?: boolean
    editorialReview?: boolean
    knowledgeQuery?: string | null
    requireClearRights?: boolean
    audit?: ArticleGenerationAudit
    articleQuality?: ArticleQuality
    /** Language of review notes a person reads in the editor. */
    noteLanguage?: Language
  },
) => {
  const {
    config,
    language,
    researchTokens,
    researchBrief,
    knowledgeBrief,
    editorialDirection,
    voice,
    citationAllowlist,
    knowledge,
    knowledgeLinks,
    xPostUrls,
    research,
    articleQuality,
    knowledgeOnly,
    freeWriting,
    allowGeneratedImages,
    officialMediaPages,
    publisherMediaPages,
  } = await buildArticleConfig(clientSiteId, prompt, opts)
  let groundingBrief = citationAllowlist
  const audit = opts?.audit
  const first = await auditArticleStep(
    audit,
    'writing',
    () => generateText(config),
    (result) => ({
      tokens: result.usage.totalTokens ?? 0,
      contentLength: result.output.content.length,
    }),
  )
  let object = first.output
  let editorialTokens = 0
  let editorialReview: EditorialOutcome | null = null

  if (opts?.editorialReview && freeWriting) {
    const answered = await answerOpenPoints(object, { prompt, config, audit })
    object = answered.draft
    editorialTokens += answered.tokens
  }

  if (opts?.editorialReview) {
    try {
      const pass = await editorialPass(object, {
        clientSiteId,
        language,
        prompt,
        config,
        groundingBrief,
        audit,
        freeWriting,
        context: {
          prompt,
          researchBrief,
          knowledgeBrief,
          editorialDirection,
          voice,
          format: opts.format,
          modules: opts.modules,
          // Free writing has the writer add a professional's figures and rules beyond the materials, on the
          // promise that they are checked. Tied to research, the check never ran on a default blog: its topics
          // are evergreen, so forty panel articles went out with no search behind them.
          verifyFacts: knowledgeOnly || freeWriting || opts.research !== false,
          // Only a knowledge-only blog's materials outrank every source: elsewhere an old page of the
          // publisher's must not shield a rule of law that has changed since (`FREE_WRITING_VERIFICATION`).
          knowledgeOnly,
          freeWriting,
          noteLanguage: opts.noteLanguage,
          articleQuality,
        },
      })
      object = pass.draft
      groundingBrief = pass.groundingBrief
      editorialTokens += pass.tokens
      editorialReview = pass.review
    } catch (error) {
      if (isAiAllowanceError(error)) throw error
      editorialReview = await reviewUnavailable(error, clientSiteId, audit)
    }
  } else await audit?.skip('review', 'disabled')

  object.sources = filterResearchSources(object.sources, groundingBrief)
  const finalized = await auditArticleStep(
    audit,
    'media',
    () =>
      finalizeArticle(applyFormat(object, opts?.format, opts?.modules), language, {
        allowGeneratedImages,
        officialMediaPages,
        publisherMediaPages,
        xPostUrls,
        clientSiteId,
        requireClearRights: opts?.requireClearRights,
        audit,
      }),
    (result) => ({
      cover: Boolean(result.articleImageUrl),
      bodyImages: (result.content.match(/<img\b/gi) ?? []).length,
    }),
  )
  const linked = await linkArticle(clientSiteId, finalized, language, { audit, siteTargets: knowledgeLinks })

  return {
    ...finalized,
    content: linked.content,
    usage: first.usage,
    researchTokens,
    research,
    knowledge,
    editorialTokens,
    linkTokens: linked.tokens,
    editorialReview,
  }
}

type EditorialOutcome = EditorialReview & {
  revised: boolean
  /** False when the revised text was not checked again; the article is then held. */
  checkedAfterRevision: boolean
  resolvedIssues?: ReviewIssue[]
  verification?: string[]
  /** How the revision was made: an edit list, a full rewrite, plus a delete-only second pass. */
  revisionMode?: 'edits' | 'rewrite'
  removalPass?: boolean
}

type EditorialPassInput = {
  clientSiteId: string
  /** The article's language, for the proofreader. */
  language: Language
  prompt: string
  config: Awaited<ReturnType<typeof buildArticleConfig>>['config']
  groundingBrief: string | null
  context: ReviewContext
  audit?: ArticleGenerationAudit
  abortSignal?: AbortSignal
  freeWriting?: boolean
}

/** The notes, not only the codes: a code alone never told which sentence the copy desk meant. */
const auditIssues = (issues: readonly ReviewIssue[]) =>
  issues.map(({ code, blocking, note }) => ({ code, blocking, note: note.slice(0, 300) }))

const withTimeout = (signal: AbortSignal | undefined, ms: number) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms)

/** A review that did not finish keeps the draft and holds it for a person. */
const reviewUnavailable = async (
  error: unknown,
  clientSiteId: string,
  audit?: ArticleGenerationAudit,
): Promise<EditorialOutcome> => {
  await reportCaughtError('Article editorial review failed', error, { clientSiteId })
  await audit?.record('ARTICLE_GENERATION_FALLBACK', {
    stage: 'review',
    reason: 'review_unavailable',
    outcome: 'draft',
  })
  return {
    approved: false,
    revised: false,
    checkedAfterRevision: false,
    issues: [
      {
        code: 'broken_structure',
        note: 'The automated editorial review did not complete.',
        key: 'reviewUnavailable',
        blocking: true,
      },
    ],
  }
}

/**
 * The revision: an edit list by default, a full rewrite only when the whole piece must change (a blocking
 * reversed stance) or the edits cannot be applied. `changes` is set for edits, so the recheck reads only new text.
 */
const reviseDraft = async (
  draft: ArticleObject,
  review: EditorialReview,
  verificationBrief: string | null,
  groundingBrief: string | null,
  input: EditorialPassInput,
) => {
  const { audit, config } = input
  const instructions =
    config.instructions +
    '\nIndependent verification supersedes conflicting original research:\n' +
    (revisionEvidence(verificationBrief) ?? '')
  let tokens = 0
  // A non-blocking tone note does not justify a rewrite, which can invent specifics in untouched text.
  if (!review.issues.some((issue) => issue.code === 'assignment_mismatch' && issue.blocking)) {
    // Code deletes the repeated sentences it safely can. The findings keep their numbers for the reviser,
    // which is told the ones already done; with nothing else to fix, no reviser is called at all.
    const repeated = repetitionEdits(draft, review.issues)
    const pending = review.issues.some((issue) => !repeated.handled.has(issue)) || !!verificationBrief
    const forReviser = {
      ...review,
      issues: review.issues.map((issue) =>
        repeated.handled.has(issue)
          ? {
              code: issue.code,
              blocking: false,
              note: 'Already resolved: the repeated sentences are deleted. Make no edit for it.',
            }
          : issue,
      ),
    }
    const edited = !pending
      ? null
      : await auditArticleStep(
          audit,
          'revision',
          () =>
            askAgainIfUnusable(
              () =>
                generateText({
                  ...config,
                  instructions,
                  prompt: buildEditPrompt(input.prompt, draft, forReviser, verificationBrief),
                  // Targeted edits need less thinking than writing, and reasoning bills as output.
                  providerOptions: aiReasoning('medium'),
                  output: Output.object({ schema: revisionEditsSchema }),
                  abortSignal: withTimeout(input.abortSignal, REVISION_TIMEOUT_MS),
                }),
              'Revision edits',
            ),
          (result) => ({
            revisionMode: 'edits',
            edits: result.output.edits.length,
            tokens: result.usage.totalTokens ?? 0,
          }),
        )
    tokens += edited?.usage.totalTokens ?? 0
    const list: RevisionEdits = edited
      ? { ...edited.output, edits: [...repeated.edits, ...edited.output.edits] }
      : {
          edits: repeated.edits,
          title: null,
          perex: null,
          answer: null,
          keyTakeaways: null,
          faq: null,
          videos: null,
          sources: null,
        }
    if (repeated.edits.length)
      await audit?.record('ARTICLE_GENERATION_STEP_COMPLETED', {
        stage: 'revision',
        revisionMode: 'deletions',
        edits: repeated.edits.length,
        tokens: 0,
      })
    const alone = new Set(review.issues.flatMap((issue, index) => (issue.code === 'tone_mismatch' ? index + 1 : [])))
    const applied = applyRevisionEdits(draft, list, { alone })
    if (applied.ok) {
      if (applied.skipped)
        await audit?.record('ARTICLE_GENERATION_FALLBACK', {
          stage: 'revision',
          reason: 'revision_edits_excerpt_not_found',
          outcome: 'partial',
          skipped: applied.skipped,
        })
      return { draft: applied.draft, changes: applied.changes, edits: list, alone, mode: 'edits' as const, tokens }
    }
    await audit?.record('ARTICLE_GENERATION_FALLBACK', {
      stage: 'revision',
      reason: `revision_edits_${applied.reason}`,
      outcome: 'rewrite',
    })
  }
  const rewritten = await auditArticleStep(
    audit,
    'revision',
    () =>
      askAgainIfUnusable(
        () =>
          generateText({
            ...config,
            instructions,
            prompt: buildRevisionPrompt(input.prompt, draft, review, verificationBrief),
            abortSignal: withTimeout(input.abortSignal, REVISION_TIMEOUT_MS),
          }),
        'Revision rewrite',
      ),
    (result) => ({ revisionMode: 'rewrite', tokens: result.usage.totalTokens ?? 0 }),
  )
  tokens += rewritten.usage.totalTokens ?? 0
  rewritten.output.sources = filterResearchSources(rewritten.output.sources, groundingBrief)
  rewritten.output.content = repairArticleHtml(rewritten.output.content)
  return {
    draft: rewritten.output,
    changes: undefined,
    edits: undefined,
    alone: undefined,
    mode: 'rewrite' as const,
    tokens,
  }
}

/**
 * One editorial pass for the editor and the autopilot: review, revise with every finding, confirm the
 * revision fixed them, and if only removable specifics still block, delete them. Only a blocking finding
 * left after that holds the article.
 */
/**
 * Free writing: a point of the assignment the draft answers only vaguely gets one more writer pass, before the
 * copy desk and the live check read it. Without it a run answered how to heat a floor with "gradually".
 */
const answerOpenPoints = async (
  draft: ArticleObject,
  input: Pick<EditorialPassInput, 'prompt' | 'config' | 'audit'>,
): Promise<{ draft: ArticleObject; tokens: number }> => {
  try {
    const check = await auditArticleStep(
      input.audit,
      'writing',
      () => openAssignmentPoints(input.prompt, draft),
      (result) => ({ openPoints: result.open, tokens: result.tokens }),
      { assignmentCheck: true },
    )
    if (!check.open.length) return { draft, tokens: check.tokens }
    const answered = await auditArticleStep(
      input.audit,
      'writing',
      () => generateText({ ...input.config, prompt: answerOpenPointsPrompt(input.prompt, draft, check.open) }),
      (result) => ({ tokens: result.usage.totalTokens ?? 0, contentLength: result.output.content.length }),
      { answersOpenPoints: true },
    )
    return { draft: answered.output, tokens: check.tokens + (answered.usage.totalTokens ?? 0) }
  } catch (error) {
    if (isAiAllowanceError(error)) throw error
    await reportCaughtError('Assignment check failed; the draft goes on as written', error)
    return { draft, tokens: 0 }
  }
}

/** The FAQ and any missing summary field, written from the finished article before the copy desk reads it. */
const writeModules = async (delivered: ArticleObject, input: EditorialPassInput) => {
  const { context } = input
  const draft = dropLongAnswer(delivered)
  const wants = missingModules(draft, context.format as ArticleFormat | undefined, context.modules as ArticleModule[])
  if (!wants) return { draft, tokens: 0 }
  try {
    const written = await auditArticleStep(
      input.audit,
      'writing',
      () =>
        askAgainIfUnusable(
          () =>
            generateText({
              ...input.config,
              prompt: buildModulePrompt(input.prompt, draft, wants),
              providerOptions: aiReasoning('medium'),
              output: Output.object({ schema: moduleSchema }),
              abortSignal: withTimeout(input.abortSignal, COMPLETION_TIMEOUT_MS),
            }),
          'Article modules',
        ),
      (result) => ({
        written: Object.entries(wants).flatMap(([field, wanted]) => (wanted ? field : [])),
        tokens: result.usage.totalTokens ?? 0,
      }),
      { modules: true },
    )
    const grounding = [context.researchBrief, context.knowledgeBrief].filter(Boolean).join('\n')
    return { draft: applyModules(draft, written.output, grounding), tokens: written.usage.totalTokens ?? 0 }
  } catch (error) {
    if (isAiAllowanceError(error) || input.abortSignal?.aborted) throw error
    await reportCaughtError('Article modules failed; the article goes on without them', error, {
      clientSiteId: input.clientSiteId,
    })
    return { draft, tokens: 0 }
  }
}

const reviewAndRevise = async (written: ArticleObject, input: EditorialPassInput) => {
  const { audit, context, abortSignal } = input
  // The review and the reader both get sound markup, whichever step produced the defect.
  const content = repairArticleHtml(written.content)
  const modules = await writeModules(content === written.content ? written : { ...written, content }, input)
  const draft = modules.draft
  const reviewed = await auditArticleStep(
    audit,
    'review',
    () => reviewArticle(draft, context),
    (result) => ({
      approved: result.review.approved,
      issueCodes: result.review.issues.map((issue) => issue.code),
      blockingCodes: result.review.issues.filter((issue) => issue.blocking).map((issue) => issue.code),
      issues: auditIssues(result.review.issues),
      evidence: result.evidence,
      tokens: result.usage.totalTokens ?? 0,
    }),
    { pass: 1 },
  )
  // The audit keeps every finding the desk made; free writing revises only some of them.
  const first = input.freeWriting ? { ...reviewed, review: freeWritingFindings(reviewed.review) } : reviewed
  const groundingBrief = [input.groundingBrief, first.verificationBrief].filter(Boolean).join('\n') || null
  const verification = first.verdicts ? [first.verdicts] : []
  let tokens = (first.usage.totalTokens ?? 0) + modules.tokens
  const unrevised = (): EditorialOutcome => ({
    ...first.review,
    revised: false,
    checkedAfterRevision: true,
    verification,
  })
  // Rewriting cannot finish a verification, so that finding alone is no reason to pay for a revision.
  const edits = first.review.issues.filter((issue) => issue.key !== 'verificationIncomplete')
  if (!edits.length) return { draft, review: unrevised(), groundingBrief, tokens }
  const recheckContext = { ...context, researchBrief: groundingBrief }
  const recheck = (
    revised: ArticleObject,
    original: ArticleObject,
    issues: ReviewIssue[],
    changes?: RevisionChange[],
    pass = 2,
  ) =>
    auditArticleStep(
      audit,
      'review',
      () => recheckRevision(revised, original, issues, recheckContext, changes),
      (result) => ({
        approved: result.review.approved,
        issueCodes: result.review.issues.map((issue) => issue.code),
        blockingCodes: result.review.issues.filter((issue) => issue.blocking).map((issue) => issue.code),
        issues: auditIssues(result.review.issues),
        resolved: result.resolvedIssues.length,
        unresolved: result.unresolved,
        tokens: result.usage.totalTokens ?? 0,
      }),
      { pass },
    )

  /**
   * The check of an edit list. A unit the checker rejects is undone by applying the list again without it,
   * and its finding is open again with the severity the first review gave it.
   */
  const checkEdits = (
    revisedDraft: ArticleObject,
    list: RevisionEdits,
    changes: RevisionChange[],
    alone?: ReadonlySet<number>,
  ) =>
    auditArticleStep(
      audit,
      'review',
      async () => {
        const result = await recheckEdits(revisedDraft, first.review.issues, recheckContext, changes)
        const undone = new Set(result.rejected.map(({ unit }) => unit))
        const kept = undone.size ? applyRevisionEdits(draft, list, { skipUnits: undone, alone }) : null
        // With every edit undone, the draft the first review read is what remains.
        const current = kept ? (kept.ok ? kept.draft : draft) : revisedDraft
        const numbers = new Set(
          changes.flatMap((change) => (change.unit && undone.has(change.unit) ? (change.finding ?? []) : [])),
        )
        const reopened = first.review.issues.filter((_, index) => numbers.has(index + 1))
        const review = reviewWithStructure(current, recheckContext, [...new Set([...result.open, ...reopened])])
        return {
          draft: current,
          ...review,
          resolved: result.resolvedIssues.filter((issue) => !reopened.includes(issue)),
          unresolved: result.unresolved,
          standing: result.standing,
          units: new Set(changes.flatMap((change) => change.unit ?? [])).size,
          undone: result.rejected,
          tokens: result.usage.totalTokens ?? 0,
        }
      },
      (result) => ({
        approved: result.approved,
        issueCodes: result.issues.map((issue) => issue.code),
        blockingCodes: result.issues.filter((issue) => issue.blocking).map((issue) => issue.code),
        issues: auditIssues(result.issues),
        resolved: result.resolved.length,
        unresolved: result.unresolved,
        units: result.units,
        undone: result.undone,
        tokens: result.tokens,
      }),
      { pass: 2 },
    )

  let revised: ArticleObject | null = null
  try {
    context.onProgress?.('revising', edits)
    const revision = await reviseDraft(
      draft,
      { ...first.review, issues: edits },
      first.verificationBrief,
      groundingBrief,
      input,
    )
    tokens += revision.tokens
    revised = revision.draft
    // An edit list is checked edit by edit and what the check rejects is undone; a rewrite has no edits to undo.
    const checked = revision.edits
      ? await checkEdits(revision.draft, revision.edits, revision.changes, revision.alone)
      : await recheck(revision.draft, draft, first.review.issues).then((result) => ({
          draft: revision.draft,
          ...result.review,
          resolved: result.resolvedIssues,
          standing: undefined as ReadonlyMap<string, string> | undefined,
          tokens: result.usage.totalTokens ?? 0,
        }))
    tokens += checked.tokens
    revised = checked.draft
    let review: EditorialOutcome = {
      issues: checked.issues,
      approved: checked.approved,
      revised: true,
      checkedAfterRevision: true,
      resolvedIssues: checked.resolved,
      verification,
      revisionMode: revision.mode,
    }

    const blocking = checked.issues.filter((issue) => issue.blocking)
    if (blocking.length && blocking.every(isRemovable)) {
      const base = checked.draft
      try {
        context.onProgress?.('revising', blocking)
        const removal = await auditArticleStep(
          audit,
          'revision',
          () =>
            generateText({
              // The desk's own model: Haiku cut half a list item of an article Sonnet had reviewed.
              model: aiModel('articleEditor', articleEditorId(context.articleQuality)),
              maxOutputTokens: 4000,
              providerOptions: aiReasoning('medium'),
              prompt: buildRemovalPrompt(base, blocking, checked.standing),
              output: Output.object({ schema: revisionEditsSchema }),
              abortSignal: withTimeout(abortSignal, 120_000),
            }),
          (result) => ({
            revisionMode: 'removal',
            edits: result.output.edits.length,
            tokens: result.usage.totalTokens ?? 0,
          }),
        )
        tokens += removal.usage.totalTokens ?? 0
        // Code, not the model, guarantees the pass only deleted, so it cannot add a new error.
        const applied = applyRevisionEdits(base, removal.output, { removalOnly: true })
        // Nothing deleted, nothing fixed: a second check of the same text only flipped a held verdict to approved.
        if (applied.ok && !applied.changes.length)
          await audit?.record('ARTICLE_GENERATION_FALLBACK', {
            stage: 'revision',
            reason: 'removal_no_edits',
            outcome: 'held',
          })
        else if (applied.ok) {
          const second = await recheck(applied.draft, base, blocking, applied.changes, 3)
          tokens += second.usage.totalTokens ?? 0
          // A deletion that cleared some findings and added nothing is kept even while another finding
          // still holds the article: the person reviewing it then sees only what is really left.
          const stillBlocking = second.review.issues.filter((issue) => issue.blocking).length
          const improved =
            second.resolvedIssues.length > 0 && !second.introduced.length && stillBlocking < blocking.length
          if (second.review.approved || improved) {
            const tips = checked.issues.filter((issue) => !issue.blocking)
            const issues = [...second.review.issues, ...tips].slice(0, 6)
            revised = applied.draft
            review = {
              ...review,
              issues,
              approved: !issues.some((issue) => issue.blocking),
              resolvedIssues: [...checked.resolved, ...second.resolvedIssues],
              removalPass: true,
            }
          }
        } else
          await audit?.record('ARTICLE_GENERATION_FALLBACK', {
            stage: 'revision',
            reason: `removal_${applied.reason}`,
            outcome: 'held',
          })
      } catch (error) {
        if (isAiAllowanceError(error)) throw error
        if (abortSignal?.aborted) throw error
        await reportCaughtError('Removal pass failed; keeping the checked revision', error, {
          clientSiteId: input.clientSiteId,
        })
      }
    }
    return { draft: revised, review, groundingBrief, tokens }
  } catch (error) {
    if (isAiAllowanceError(error)) throw error
    if (abortSignal?.aborted) throw error
    await audit?.record('ARTICLE_GENERATION_FALLBACK', {
      stage: audit.stageForError(error) ?? 'revision',
      reason: 'revision_or_review_unavailable',
      outcome: 'available_draft',
    })
    await reportCaughtError('Article revision or its check failed; returning the available draft', error, {
      clientSiteId: input.clientSiteId,
    })
    // Only edits were pending, so the reviewed original is publishable as it stands.
    if (first.review.approved || !revised) return { draft, review: unrevised(), groundingBrief, tokens }
    // The revision probably fixed the blockers, but nothing confirmed it: keep it and hold the article.
    const review: EditorialOutcome = {
      approved: false,
      revised: true,
      checkedAfterRevision: false,
      issues: [
        {
          code: 'broken_structure',
          note: 'The revised draft could not be checked. Review it before publishing.',
          key: 'uncheckedRevision',
          blocking: true,
        },
      ],
      verification,
    }
    return { draft: revised, review, groundingBrief, tokens }
  }
}

/** The review and its revision, then the spelling and grammar of what they leave: a failed pass keeps the draft. */
const editorialPass = async (written: ArticleObject, input: EditorialPassInput) => {
  const pass = await reviewAndRevise(written, input)
  try {
    const proofed = await auditArticleStep(
      input.audit,
      'revision',
      // It took 5 to 15 s in the eval; a stuck call must not hold a finished article.
      () => proofreadArticle(pass.draft, input.language, withTimeout(input.abortSignal, 90_000)),
      (result) => ({ corrections: result.applied.length, rejected: result.skipped.length, tokens: result.tokens }),
      { proofreading: true },
    )
    return { ...pass, draft: proofed.draft, tokens: pass.tokens + proofed.tokens }
  } catch (error) {
    if (isAiAllowanceError(error) || input.abortSignal?.aborted) throw error
    await reportCaughtError('Proofreading failed; the article goes on as reviewed', error, {
      clientSiteId: input.clientSiteId,
    })
    return pass
  }
}

// A revision rewrites the whole article, so it needs about as long as the draft; 90 s left no margin.
const REVISION_TIMEOUT_MS = 300_000
const COMPLETION_TIMEOUT_MS = 240_000

export const streamArticle = async (
  clientSiteId: string,
  prompt: string,
  opts: {
    abortSignal?: AbortSignal
    /** Stops only the writer, so a cut draft can still be reviewed and finished. */
    writerSignal?: AbortSignal
    research?: ResearchOption
    researchDepth?: ResearchDepth
    fallbackWithoutResearch?: boolean
    allowGeneratedImages?: boolean
    useKnowledge?: boolean
    language?: Language
    /** The editor's interface language, for review notes. */
    noteLanguage?: Language
    format?: ArticleFormat
    modules?: readonly ArticleModule[]
    /** The article being regenerated, so it is never offered as its own link target. */
    articleId?: string | null
    audit?: ArticleGenerationAudit
    articleQuality?: ArticleQuality
  } = {},
) => {
  const audit = opts.audit
  const {
    config,
    language,
    researchTokens,
    researchBrief,
    knowledgeBrief,
    editorialDirection,
    voice,
    citationAllowlist,
    knowledge,
    knowledgeLinks,
    xPostUrls,
    researchSources,
    research,
    articleQuality,
    knowledgeOnly,
    freeWriting,
    allowGeneratedImages,
    officialMediaPages,
    publisherMediaPages,
  } = await buildArticleConfig(clientSiteId, prompt, {
    ...opts,
    knowledgeQuery: opts.useKnowledge === false ? null : prompt,
    illustrative: true,
  })
  let groundingBrief = citationAllowlist
  const result = streamText({ ...config, abortSignal: opts.writerSignal ?? opts.abortSignal })

  let linkTokens = 0
  // Caption labels follow the requested article language, including a selected translation tab.
  const finalize = async (object: ArticleObject, callbacks?: FinalizeCallbacks) => {
    const finalized = await auditArticleStep(
      audit,
      'media',
      () =>
        finalizeArticle(
          applyFormat(
            { ...object, sources: filterResearchSources(object.sources, groundingBrief) },
            opts.format,
            opts.modules,
          ),
          language,
          {
            ...callbacks,
            allowGeneratedImages,
            officialMediaPages,
            publisherMediaPages,
            xPostUrls,
            clientSiteId,
            audit,
            illustrative: opts.format === 'story',
          },
        ),
      (result) => ({
        cover: Boolean(result.articleImageUrl),
        bodyImages: (result.content.match(/<img\b/gi) ?? []).length,
      }),
    )
    const linked = await linkArticle(clientSiteId, finalized, language, {
      excludeId: opts.articleId,
      abortSignal: callbacks?.abortSignal ?? opts.abortSignal,
      audit,
      siteTargets: knowledgeLinks,
    })
    linkTokens += linked.tokens
    return { ...finalized, content: linked.content }
  }

  let editorialTokens = 0
  let editorialReview: EditorialOutcome | null = null
  const review = async (draft: ArticleObject, onProgress?: ReviewContext['onProgress']) => {
    draft.sources = filterResearchSources(draft.sources, groundingBrief)
    const pass = await editorialPass(draft, {
      clientSiteId,
      language,
      prompt,
      config,
      groundingBrief,
      audit,
      freeWriting,
      abortSignal: opts.abortSignal,
      context: {
        prompt,
        researchBrief,
        knowledgeBrief,
        editorialDirection,
        voice,
        format: opts.format,
        modules: opts.modules,
        abortSignal: opts.abortSignal,
        verifyFacts: knowledgeOnly || freeWriting || opts.research !== false,
        knowledgeOnly,
        freeWriting,
        illustrative: true,
        noteLanguage: opts.noteLanguage,
        articleQuality,
        onProgress,
      },
    }).catch(async (error) => {
      if (isAiAllowanceError(error) || opts.abortSignal?.aborted) throw error
      return { draft, groundingBrief, tokens: 0, review: await reviewUnavailable(error, clientSiteId, audit) }
    })
    groundingBrief = pass.groundingBrief
    editorialTokens += pass.tokens
    editorialReview = pass.review
    return pass.draft
  }

  let completionTokens = 0
  // The writer's own config, so the fields match the format, modules and sources it wrote the body from.
  const completeDraft = async (body: { title: string; perex: string; content: string }): Promise<ArticleObject> => {
    const slots = slotCounts(body.content)
    const tail = await auditArticleStep(
      audit,
      'writing',
      () =>
        generateText({
          ...config,
          prompt: `${prompt}

Your previous answer was cut off after the article below. The article is final: do not rewrite it. Return only the remaining fields for exactly this text. It has ${slots.IMAGE} image, ${slots.POLL} poll, ${slots.QUIZ} quiz, ${slots.VIDEO} video and ${slots.XPOST} X post slots; return exactly that many entries of each, in slot order.

Title: ${body.title}
Perex: ${body.perex}

${body.content}`,
          output: Output.object({ schema: articleSchema.omit({ title: true, perex: true, content: true }) }),
          abortSignal: withTimeout(opts.abortSignal, COMPLETION_TIMEOUT_MS),
        }),
      (result) => ({ tokens: result.usage.totalTokens ?? 0 }),
      { completion: true },
    )
      .then((result) => {
        completionTokens += result.usage.totalTokens ?? 0
        return result.output
      })
      .catch(async (error) => {
        if (isAiAllowanceError(error) || opts.abortSignal?.aborted) throw error
        await reportCaughtError('Draft completion failed', error, { clientSiteId })
        return null
      })
    return {
      ...body,
      ...(tail ?? {
        answer: '',
        keyTakeaways: [],
        faq: [],
        coverImage: { type: 'photo' as const, query: body.title, broaderQuery: '', ownProduct: false },
        images: [],
        polls: [],
        quizzes: [],
        videos: [],
        xPosts: [],
        tags: [],
        sources: [],
      }),
    }
  }
  return {
    result,
    finalize,
    review,
    completeDraft,
    researchTokens,
    researchSources,
    research,
    knowledge,
    get editorialTokens() {
      return editorialTokens
    },
    get linkTokens() {
      return linkTokens
    },
    get completionTokens() {
      return completionTokens
    },
    get editorialReview() {
      return editorialReview
    },
  }
}
