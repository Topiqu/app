// `createError` messages arrive on the FetchError's `data`; `error.message` is only the transport summary.
// Nitro answers an unhandled error with the literal "Server Error", which says less than the caller's fallback.
export const fetchErrorMessage = (error: unknown, fallback: string) => {
  const message = (error as { data?: { message?: string } } | null | undefined)?.data?.message
  return message && message !== 'Server Error' ? message : fallback
}

/** The title says what failed, the description why, when the server gave a reason. */
export const errorToast = (error: unknown, title: string) => ({
  color: 'error' as const,
  title,
  description: fetchErrorMessage(error, '') || undefined,
})
