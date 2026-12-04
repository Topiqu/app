import type { H3Event } from 'h3'

import mjml2html from 'mjml'
import { getCookie } from 'h3'
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses'

interface EmailData {
  event?: H3Event
  to: string
  lang?: Language
  template: string
  data: Record<string, string>
  abortSignal?: AbortSignal
}

const messageCache = new Map<Language, any>()
const templateCache = new Map<string, string>()

type Messages = ReturnType<(typeof messageCache)['get']>

let sesClient: SESClient | null = null

const getSesClient = () => {
  if (!sesClient) {
    const config = useRuntimeConfig()
    sesClient = new SESClient({
      region: config.awsRegion,
      credentials: {
        accessKeyId: config.awsAccessKeyId,
        secretAccessKey: config.awsSecretAccessKey,
      },
    })
  }
  return sesClient
}

const getEmailLocaleMessages = async (locale: Language): Promise<Messages> => {
  if (!messageCache.has(locale)) {
    try {
      const messages = await useStorage('assets:emails:locales').getItem(`${locale}.json`)
      messageCache.set(locale, messages)
    } catch {
      const fallback = await useStorage('assets:emails:locales').getItem(`en.json`)
      messageCache.set(locale, fallback)
    }
  }
  return messageCache.get(locale)
}

const getEmailTemplate = async (id: string): Promise<string> => {
  if (!templateCache.has(id)) {
    try {
      const item = await useStorage('assets:emails:templates').getItemRaw(`${id}.mjml`)
      if (!item) throw createError(`Email template "${id}" not found in storage`)

      let template = ''

      if (typeof item === 'string') {
        template = item
      } else if (item && typeof item === 'object' && 'byteLength' in item) {
        template = new TextDecoder().decode(new Uint8Array(item as any))
      } else if (item && typeof item === 'object' && 'data' in item && Array.isArray((item as any).data)) {
        template = new TextDecoder().decode(new Uint8Array((item as any).data))
      } else if (Array.isArray(item)) {
        template = new TextDecoder().decode(new Uint8Array(item))
      } else {
        template = String(item)
      }

      if (template.startsWith('60,109,106') || template.startsWith('60, 109, 106')) {
        const arr = template.split(',').map((c) => parseInt(c.trim(), 10))
        template = new TextDecoder().decode(new Uint8Array(arr))
      }

      templateCache.set(id, template)
    } catch (error) {
      throw createError(`An error occured while trying to get email template "${id}": ${error}`)
    }
  }
  return templateCache.get(id) as string
}

export const sendEmail = async ({ event, to, template, data, lang: forcedLang, abortSignal }: EmailData) => {
  const lang = forcedLang ?? (event ? (getCookie(event, 'i18n_lang') as Language | undefined) : undefined) ?? 'en'

  const messages = await getEmailLocaleMessages(lang)
  if (!messages) throw createError(`Email locale messages for "${lang}" not found`)

  const mjmlTemplate = await getEmailTemplate(template)

  const translate = (key: string, params?: Record<string, string>): string => {
    const path = key.split('.')
    let value: any = messages
    for (const segment of path) {
      value = value?.[segment]
      if (value === undefined) break
    }
    let str = typeof value === 'string' ? value : ''
    if (!str) return key
    if (params) {
      str = str.replace(/{(\w+)}/g, (_, k) => params[k] ?? `{${k}}`)
    }
    return str.replace(/\{t:([^}]+)\}/g, (_, k: string) => translate(k, params))
  }

  const cdnUrl = useRuntimeConfig().public.cdnUrl
  const enrichedData: Record<string, string> = {
    logoUrl: `${cdnUrl}/app-logo.png`,
    expirationText: translate(
      `verificationCode.${data.expirationKey === 'resetExpiration' ? 'resetExpiration' : 'expiration'}`,
    ),
    ...data,
    tenantLogoUrl: data.tenantLogoUrl || `${cdnUrl}/app-logo.png`,
  }

  let parsedMjml = mjmlTemplate
  // Line breaks become <br> only after escaping, so a value can break lines but never add markup.
  const htmlData = Object.fromEntries(
    Object.entries(enrichedData).map(([key, value]) => [key, escapeHtml(value).replaceAll('\n', '<br>')]),
  )

  for (const [k, v] of Object.entries(htmlData)) {
    parsedMjml = parsedMjml.replace(new RegExp(`{\\s*${k}\\s*}`, 'g'), () => v)
  }
  parsedMjml = parsedMjml.replace(/\{t:([^}]+)\}/g, (_, key: string) => translate(key, htmlData))

  let finalHtml: string
  try {
    const { html: rawHtml, errors } = await mjml2html(parsedMjml, {
      validationLevel: 'soft',
    })

    if (errors.length) {
      // Parser diagnostics include rendered content, which can contain verification secrets.
      console.warn('[MJML Validation Warnings]:', { template, count: errors.length })
    }

    finalHtml = rawHtml
  } catch {
    console.error('[MJML Compilation Error]:', { template })
    throw createError('MJML compilation failed due to a syntax or parser error.')
  }

  const config = useRuntimeConfig()
  const client = getSesClient()

  const textKeys: Record<string, string[]> = {
    verificationCode: [
      'greeting',
      'intro',
      data.expirationKey === 'resetExpiration' ? 'resetExpiration' : 'expiration',
    ],
    newComment: ['greeting', 'intro', 'button'],
    commentReply: ['greeting', 'intro', 'parent', 'button'],
    deleteComment: ['greeting', 'intro', 'reason'],
    userBan: ['greeting', data.introKey || 'intro_no_reason'],
    tenantInvitation: ['greeting', 'intro', 'community', 'followers', 'website', 'access', 'button', 'expiration'],
    tenantMemberRemoved: ['greeting', 'intro', 'removedBy', 'removedAt', 'otherTenants', 'contact'],
    creditsDepleted: ['greeting', 'intro', 'paused', 'safe'],
    articleHeld: ['greeting', 'intro', 'reason'],
    articleBatchFinished: ['greeting', 'intro', 'summary'],
    accountDeletionConfirm: ['greeting', 'intro', 'note'],
    accountDeletionScheduled: ['greeting', 'intro', 'note'],
    accountDeletionReminder: ['greeting', 'intro', 'note'],
    accountDeletionRestored: ['greeting', 'intro', 'note'],
    accountDeletionBlogClosing: ['greeting', 'intro', 'note'],
    accountDeletionBlogKept: ['greeting', 'intro', 'note'],
  }
  const textParts = (textKeys[template] || ['intro'])
    .map((key) => translate(`${template}.${key}`, enrichedData))
    .filter((value) => value && !value.startsWith(`${template}.`))
  if (template === 'verificationCode') textParts.splice(2, 0, data.verificationCode || '')
  if (data.commentUrl) textParts.push(data.commentUrl)
  if (data.topUpUrl) textParts.push(`${translate(`${template}.button`, enrichedData)}: ${data.topUpUrl}`)
  if (data.holdDetails) textParts.push(data.holdDetails)
  if (data.reviewUrl) textParts.push(`${translate(`${template}.button`, enrichedData)}: ${data.reviewUrl}`)
  if (data.actionUrl) textParts.push(`${translate(`${template}.button`, enrichedData)}: ${data.actionUrl}`)
  if (data.unsubscribeUrl)
    textParts.push(`${translate(`${template}.unsubscribe.text`, enrichedData)} ${data.unsubscribeUrl}`)
  const textBody = textParts
    .join('\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')

  const command = new SendEmailCommand({
    Source: config.email.from,
    Destination: { ToAddresses: [to] },
    Message: {
      Subject: {
        Data: translate(`${template}.subject`, data),
        Charset: 'UTF-8',
      },
      Body: {
        Html: {
          Data: finalHtml,
          Charset: 'UTF-8',
        },
        Text: {
          Data: textBody,
          Charset: 'UTF-8',
        },
      },
    },
  })

  try {
    await client.send(command, { abortSignal })
  } catch (error) {
    console.error('[SES Email Error]:', error)
    throw createError(`Failed to send email via SES: ${error}`)
  }
}
