import type { McpApi } from '~~/server/utils/mcp'

import { mcpServer } from '~~/server/utils/mcp'
import { createMcpHandler } from '@modelcontextprotocol/server'

const noApi: McpApi = async () => {
  throw createError({ statusCode: 401, message: 'Missing API Key' })
}
// Stateless and JSON only: a tool is one API request, so nothing is streamed or remembered between calls.
const handler = createMcpHandler(
  ({ authInfo }) => mcpServer(authInfo?.scopes ?? [], (authInfo?.extra?.api as McpApi | undefined) ?? noApi),
  { responseMode: 'json' },
)
// Nitro's global `$fetch` answers a relative URL in-process. Typed loosely: Nitro types it by route,
// and a path built at run time sends that inference past its depth limit.
const localFetch = (url: string, options: Record<string, unknown>) =>
  (globalThis.$fetch as unknown as (url: string, options: Record<string, unknown>) => Promise<unknown>)(url, options)

/**
 * The `/api/v1` contract as MCP tools, for agents that take a server URL and a bearer key. It holds
 * no access rule of its own: a tool calls the REST route with the caller's key, and that route decides.
 */
export default defineEventHandler(async (event) => {
  const { key } = await authenticateApiKey(event).catch((error: unknown) => {
    // An MCP client reads this header to learn that the endpoint wants a bearer token.
    if ((error as { statusCode?: number }).statusCode === 401)
      setResponseHeader(event, 'WWW-Authenticate', 'Bearer realm="Topiqu API"')
    throw error
  })
  const apiKey = sentApiKey(event)!
  const host = getRequestHeader(event, 'host')
  // Only the headers named here: forwarding the MCP request's own (its length, its session) would
  // describe a different body. The client's address keeps per-IP limits and the audit log true.
  const api: McpApi = ({ method = 'GET', path, query, body, idempotencyKey }) =>
    localFetch(`/api/v1${path}`, {
      method,
      query,
      body,
      headers: {
        'x-api-key': apiKey,
        'x-forwarded-for': getIp(event),
        ...(host ? { host } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
    })

  return handler.fetch(new Request(getRequestURL(event), { method: event.method, headers: event.headers }), {
    authInfo: { token: apiKey, clientId: key.id, scopes: key.scopes, extra: { api } },
    ...(event.method === 'POST' ? { parsedBody: await readBody(event) } : {}),
  })
})
