// @vitest-environment node
import { createError } from 'h3'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { McpApi } from '../../server/utils/mcp'

import { stubNitroImports } from '../helpers/nitroImports'

await stubNitroImports(import('../../server/utils/articleViewerAccess'), 'publicArticleWhere')
await stubNitroImports(import('../../server/utils/externalApi'), 'externalArticleSelect')
const reportCaughtError = vi.fn()
vi.stubGlobal('reportCaughtError', reportCaughtError)

const { MCP_TOOLS, mcpServer } = await import('../../server/utils/mcp')

const api = vi.fn<McpApi>()
const handler = createMcpHandler(({ authInfo }) => mcpServer(authInfo?.scopes ?? [], api), { responseMode: 'json' })

/** One JSON-RPC request through the real protocol layer, as a 2025-era client sends it. */
const rpc = async (scopes: string[], method: string, params: Record<string, unknown> = {}) => {
  const response = await handler.fetch(
    new Request('https://blog.example/api/v1/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
    { authInfo: { token: 'sk_test', clientId: 'key-1', scopes } },
  )
  const text = await response.text()
  // The stateless leg may frame its one answer as a server-sent event.
  const json = response.headers.get('content-type')?.includes('text/event-stream')
    ? text
        .split('\n')
        .find((line) => line.startsWith('data: '))!
        .slice(6)
    : text
  return JSON.parse(json) as { result?: any; error?: { code: number; message: string } }
}
const call = (scopes: string[], name: string, args: Record<string, unknown> = {}) =>
  rpc(scopes, 'tools/call', { name, arguments: args })
const ALL = ['READ', 'WRITE', 'PUBLISH', 'GENERATE', 'ANALYTICS']

beforeEach(() => {
  vi.clearAllMocks()
  api.mockResolvedValue({ data: { ok: true } })
})
afterAll(() => handler.close())

describe('MCP tools', () => {
  it('lists only what the key may do', async () => {
    const names = async (scopes: string[]) =>
      (await rpc(scopes, 'tools/list')).result.tools.map((tool: { name: string }) => tool.name)
    expect(await names(['READ'])).toEqual(['list_articles', 'get_article'])
    expect(await names(['READ', 'ANALYTICS'])).toEqual(['list_articles', 'get_article', 'get_results'])
    expect(await names(ALL)).toEqual(MCP_TOOLS.map((tool) => tool.name))
  })

  it('refuses a tool outside the key’s scopes without calling the API', async () => {
    const answer = await call(['READ'], 'generate_article', { requestId: 'request-1', topic: 'Chilli sauces' })
    expect(answer.error ?? answer.result.isError).toBeTruthy()
    expect(api).not.toHaveBeenCalled()
  })

  it('marks which tools change the site, so a client asks before them', async () => {
    const { tools } = (await rpc(ALL, 'tools/list')).result
    const changing = tools.filter((tool: any) => !tool.annotations.readOnlyHint).map((tool: any) => tool.name)
    expect(changing).toEqual(['create_article', 'update_article', 'generate_article'])
  })

  it.each([
    ['get_brand_context', {}, { path: '/context' }],
    ['search_knowledge', { query: 'habanero' }, { path: '/knowledge', query: { query: 'habanero' } }],
    ['list_articles', { limit: 5 }, { path: '/articles', query: { limit: 5 } }],
    ['get_article', { id: 'a1', format: 'markdown' }, { path: '/articles/a1', query: { format: 'markdown' } }],
    ['get_generation', { id: 'g1' }, { path: '/generations/g1' }],
    ['get_results', { days: 7 }, { path: '/results', query: { days: 7 } }],
    [
      'create_article',
      { requestId: 'request-1', article: { title: 'Title', content: '<p>Text</p>' } },
      {
        method: 'POST',
        path: '/articles',
        body: { title: 'Title', content: '<p>Text</p>', status: 'draft' },
        idempotencyKey: 'request-1',
      },
    ],
    [
      'update_article',
      { id: 'a1', changes: { title: 'New', expectedVersion: 3 } },
      { method: 'PATCH', path: '/articles/a1', body: { title: 'New', expectedVersion: 3 } },
    ],
    [
      'generate_article',
      { requestId: 'request-1', topic: 'Chilli sauces' },
      { method: 'POST', path: '/articles/generate', body: { topic: 'Chilli sauces' }, idempotencyKey: 'request-1' },
    ],
  ])('%s is one API request', async (name, args, request) => {
    const answer = await call(ALL, name, args)
    expect(answer.result.isError).toBeFalsy()
    expect(JSON.parse(answer.result.content[0].text)).toEqual({ data: { ok: true } })
    expect(JSON.parse(JSON.stringify(api.mock.calls[0]![0]))).toEqual(request)
  })

  it.each(['../webhooks', 'a1/translations', 'a1?format=stored', ''])(
    'never puts the ID %j into a request path',
    async (id) => {
      const answer = await call(ALL, 'get_article', { id })
      expect(answer.error ?? answer.result.isError).toBeTruthy()
      expect(api).not.toHaveBeenCalled()
    },
  )

  it('needs a request ID before it spends credits', async () => {
    const answer = await call(ALL, 'generate_article', { topic: 'Chilli sauces' })
    expect(answer.error ?? answer.result.isError).toBeTruthy()
    expect(api).not.toHaveBeenCalled()
  })

  it('answers with the API’s own refusal', async () => {
    api.mockRejectedValue(
      Object.assign(new Error('fetch failed'), {
        statusCode: 403,
        data: createError({ statusCode: 403, message: 'API key lacks the PUBLISH scope' }),
      }),
    )
    const answer = await call(ALL, 'create_article', { article: { title: 'Title', status: 'published' } })
    expect(answer.result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: '403: API key lacks the PUBLISH scope' }],
    })
    expect(reportCaughtError).not.toHaveBeenCalled()
  })

  it('reports a failure that is not an API answer and tells the agent nothing about it', async () => {
    api.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'))
    const answer = await call(ALL, 'list_articles')
    expect(answer.result).toMatchObject({ isError: true, content: [{ type: 'text', text: 'The request failed.' }] })
    expect(reportCaughtError).toHaveBeenCalled()
  })
})

describe('POST /api/v1/mcp', () => {
  const secret = `sk_${'a1'.repeat(32)}`
  const localFetch = vi.fn()
  const setResponseHeader = vi.fn()
  const authenticateApiKey = vi.fn()

  beforeEach(() => {
    localFetch.mockResolvedValue({ data: [] })
    authenticateApiKey.mockResolvedValue({ key: { id: 'key-1', scopes: ['READ'] } })
    vi.stubGlobal('defineEventHandler', (route: unknown) => route)
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('authenticateApiKey', authenticateApiKey)
    vi.stubGlobal('sentApiKey', () => secret)
    vi.stubGlobal('setResponseHeader', setResponseHeader)
    vi.stubGlobal(
      'getRequestHeader',
      (event: { headers: Headers }, name: string) => event.headers.get(name) ?? undefined,
    )
    vi.stubGlobal('getRequestURL', () => new URL('https://blog.example/api/v1/mcp'))
    vi.stubGlobal('getIp', () => '203.0.113.9')
    vi.stubGlobal('readBody', async (event: { body: unknown }) => event.body)
    vi.stubGlobal('$fetch', localFetch)
  })

  const event = (body: unknown) => ({
    method: 'POST',
    body,
    headers: new Headers({
      host: 'blog.example',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${secret}`,
      'content-length': '999',
      'mcp-session-id': 'session-1',
    }),
  })
  const route = async () =>
    ((await import('../../server/api/v1/mcp')) as unknown as { default: (event: unknown) => Promise<Response> }).default

  it('calls the API with the caller’s key and none of the MCP request’s own headers', async () => {
    const response = await (
      await route()
    )(
      event({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_articles', arguments: { limit: 3 } },
      }),
    )
    expect(response.status).toBe(200)
    expect(localFetch).toHaveBeenCalledWith('/api/v1/articles', {
      method: 'GET',
      query: { limit: 3 },
      body: undefined,
      headers: { 'x-api-key': secret, 'x-forwarded-for': '203.0.113.9', host: 'blog.example' },
    })
  })

  it('tells a client without a key that it wants a bearer token', async () => {
    authenticateApiKey.mockRejectedValue(createError({ statusCode: 401, message: 'Missing API Key' }))
    await expect((await route())(event({}))).rejects.toMatchObject({ statusCode: 401 })
    expect(setResponseHeader).toHaveBeenCalledWith(expect.anything(), 'WWW-Authenticate', 'Bearer realm="Topiqu API"')
    expect(localFetch).not.toHaveBeenCalled()
  })
})
