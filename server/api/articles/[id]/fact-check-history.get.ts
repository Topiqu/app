import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(event, z.object({ id: z.string().uuid() }).parse)
  const { reportId } = await getValidatedQuery(event, z.object({ reportId: z.string().uuid().optional() }).parse)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  return readFactCheckHistory(event, id, reportId)
})
