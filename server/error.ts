import { defineNitroErrorHandler } from 'nitropack/runtime'

import { localizeError } from './utils/errorMessage'

// Runs before Nuxt's and Nitro's handlers (`nuxt.config.ts` puts it first) and leaves the response to them.
export default defineNitroErrorHandler((error, event) => localizeError(error, event))
