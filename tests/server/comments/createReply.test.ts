import { createError } from 'h3'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { stubEventLog } from '../../helpers/eventLog'
import { stubNitroImports } from '../../helpers/nitroImports'
import { CommentCreateSchema } from '../../../shared/databaseSchemas'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/articleViewerAccess'), 'canReadArticle')
}

describe('POST /api/comments reply', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.unstubAllGlobals()
    await stubImports()
  })

  const setup = async (
    parentContent: string,
    options: {
      commentsEnabled?: boolean
      commentGifsEnabled?: boolean
      allowedComments?: boolean
      gifUrl?: string
      limited?: (key: string) => boolean
    } = {},
  ) => {
    const body = {
      articleId: 'article-1',
      parentId: 'parent-1',
      content: 'ffuuuuuuuj',
      gifUrl: options.gifUrl ?? null,
    }
    const create = vi.fn().mockResolvedValue({ id: 'reply-1', content: body.content, parentId: body.parentId })
    const findFirst = vi.fn().mockResolvedValue({
      content: parentContent,
      user: {
        id: 'parent-user',
        username: 'usbejr',
        email: 'parent@example.com',
        language: 'cs',
        allowEmail: true,
      },
    })
    const sendEmail = vi.fn().mockRejectedValue(new URIError('String contained an illegal UTF-16 sequence'))
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('useServerI18n', async () => ({ translate: () => 'message' }))
    vi.stubGlobal('requireUser', async () => ({ id: 'reply-user', name: 'Author', avatarUrl: null }))
    vi.stubGlobal('readValidatedBody', async () => body)
    vi.stubGlobal('sanitizeHtml', (content: string) => content)
    vi.stubGlobal('commentAudience', async () => [])
    vi.stubGlobal('unsubscribeUrl', () => 'https://example.com/unsubscribe')
    vi.stubGlobal('sendEmail', sendEmail)
    vi.stubGlobal('reportCaughtError', vi.fn().mockResolvedValue(undefined))
    const consumeRateLimit = vi.fn(async (key: string) => !options.limited?.(key))
    vi.stubGlobal('consumeRateLimit', consumeRateLimit)
    const db = {
      article: {
        findUnique: vi.fn().mockResolvedValue({
          id: body.articleId,
          clientSiteId: 'site-1',
          allowedComments: options.allowedComments ?? true,
          userId: 'article-author',
          slug: 'article',
          language: 'cs',
          title: 'Article',
          status: 'published',
          releaseAt: null,
          deletedAt: null,
          clientSite: {
            domain: 'example.com',
            commentsEnabled: options.commentsEnabled ?? true,
            commentGifsEnabled: options.commentGifsEnabled ?? true,
            deletedAt: null,
          },
        }),
      },
      userBan: { findFirst: vi.fn().mockResolvedValue(null) },
      comment: { findFirst, create },
    }
    vi.stubGlobal('prisma', db)
    vi.stubGlobal('getEnhancedPrisma', async () => db)
    const events = stubEventLog()
    const handler = (await import('../../../server/api/comments/index.post')).default
    const event = { waitUntil: (work: Promise<unknown>) => work }
    return { run: () => handler(event as never), create, findFirst, sendEmail, consumeRateLimit, events }
  }

  it('blocks replies for the whole tenant even when the article allows comments', async () => {
    const { run, create, sendEmail, events } = await setup('Parent', { commentsEnabled: false })
    await expect(run()).rejects.toMatchObject({ statusCode: 403 })
    expect(create).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
    expect(events.recorded).toEqual([])
  })

  it('keeps per-article restrictions when tenant comments are enabled', async () => {
    const { run, create } = await setup('Parent', { allowedComments: false })
    await expect(run()).rejects.toMatchObject({ statusCode: 403 })
    expect(create).not.toHaveBeenCalled()
  })

  it('rejects a GIF submitted directly to the API when tenant GIFs are disabled', async () => {
    const { run, create } = await setup('Parent', {
      commentGifsEnabled: false,
      gifUrl: 'https://media.giphy.com/media/abc/giphy.gif',
    })
    await expect(run()).rejects.toMatchObject({ statusCode: 403 })
    expect(create).not.toHaveBeenCalled()
  })

  it('stops a commenter over the limit before anything is saved or sent', async () => {
    const { run, create, sendEmail, consumeRateLimit } = await setup('Parent', {
      limited: (key) => key === 'comment:reply-user',
    })
    await expect(run()).rejects.toMatchObject({ statusCode: 429 })
    expect(consumeRateLimit).toHaveBeenCalledWith('comment:reply-user', 10, 300)
    expect(create).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('saves the reply but stops mailing a person the commenter keeps answering', async () => {
    const { run, create, sendEmail } = await setup('Parent', {
      limited: (key) => key === 'comment-mail:reply-user:parent-user',
    })
    await expect(run()).resolves.toMatchObject({ id: 'reply-1' })
    expect(create).toHaveBeenCalledOnce()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('still saves text-only replies when GIFs are disabled', async () => {
    const { run, create, sendEmail, events } = await setup('Parent', { commentGifsEnabled: false })
    sendEmail.mockResolvedValueOnce(undefined as never)
    await expect(run()).resolves.toMatchObject({ id: 'reply-1' })
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ gifUrl: null }) }))
    expect(events.recorded).toEqual([
      expect.objectContaining({ type: 'COMMENT_CREATED', clientSiteId: 'site-1', subjectId: 'reply-1' }),
    ])
  })

  it('saves a reply when its notification fails and keeps emoji whole in the email excerpt', async () => {
    const parentContent = `${'a'.repeat(49)}👇🏿 more text`
    const { run, create, findFirst, sendEmail } = await setup(parentContent)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      await expect(run()).resolves.toMatchObject({ id: 'reply-1' })
      expect(create).toHaveBeenCalledOnce()
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'parent-1', articleId: 'article-1', deletedAt: null } }),
      )
      expect(sendEmail).toHaveBeenCalledOnce()
      expect(create.mock.invocationCallOrder[0]).toBeLessThan(sendEmail.mock.invocationCallOrder[0]!)

      const email = sendEmail.mock.calls[0]![0]
      expect(email.data.parentContent).toBe(`${'a'.repeat(49)}👇🏿...`)
      expect(email.data.commentUrl).toContain('#comment-reply-1')
      expect(() => encodeURIComponent(email.data.parentContent)).not.toThrow()
      expect(reportCaughtError).toHaveBeenCalledWith('Comment email delivery failed', expect.any(URIError), {
        commentId: 'reply-1',
        clientSiteId: 'site-1',
      })
    } finally {
      logged.mockRestore()
    }
  })
})

describe('POST /api/comments body', () => {
  it('accepts what the comment form sends, which names no author', () => {
    const body = { articleId: 'article-1', content: 'Hello', gifUrl: null }
    expect(CommentCreateSchema.parse(body)).toEqual(body)
    expect(CommentCreateSchema.parse({ ...body, parentId: 'parent-1' })).toMatchObject({ parentId: 'parent-1' })
  })

  it('takes neither an author nor moderation state from the body', () => {
    const parsed = CommentCreateSchema.safeParse({
      articleId: 'article-1',
      content: 'Hello',
      userId: 'someone-else',
      sentimentStatus: 'DONE',
    })
    expect(parsed.data ?? {}).not.toHaveProperty('userId')
    expect(parsed.data ?? {}).not.toHaveProperty('sentimentStatus')
  })
})
