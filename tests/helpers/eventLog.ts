import { vi } from 'vitest'

import type { EventInput } from '../../server/utils/apiEvents'

import * as apiEvents from '../../server/utils/apiEvents'

/**
 * The event log as route and task tests see it: the pure builders stay real, writes and fan-out are recorded
 * instead of reaching the database. `recorded` lists every event in the order it was recorded or emitted.
 */
export const stubEventLog = () => {
  const recorded: EventInput[] = []
  const recordEvent = vi.fn(async (_db: unknown, input: EventInput) => {
    recorded.push(input)
    return `evt_${recorded.length}`
  })
  const emitEvent = vi.fn(async (input: EventInput) => {
    recorded.push(input)
  })
  const emitArticleEvent = vi.fn(
    async (...args: Parameters<typeof apiEvents.articleEvent>) => void recorded.push(apiEvents.articleEvent(...args)),
  )
  const emitTranslationChange = vi.fn(
    async (
      type: Parameters<typeof apiEvents.emitTranslationChange>[0],
      translation: Parameters<typeof apiEvents.translationEvent>[1],
    ) => {
      if (type) recorded.push(apiEvents.translationEvent(type, translation))
    },
  )
  const fanOutEvents = vi.fn(async () => undefined)
  const stubs = {
    recordEvent,
    emitEvent,
    emitArticleEvent,
    emitTranslationChange,
    fanOutEvents,
    fanOutEvent: vi.fn(async () => undefined),
    articleEvent: apiEvents.articleEvent,
    translationEvent: apiEvents.translationEvent,
    articleUpdateEvent: apiEvents.articleUpdateEvent,
    articleChanges: apiEvents.articleChanges,
    translationChangeEvent: apiEvents.translationChangeEvent,
  }
  for (const [name, value] of Object.entries(stubs)) vi.stubGlobal(name, value)
  return { recorded, ...stubs }
}

/** For database tests: events are really inserted in the writer's transaction; fan-out to webhooks is recorded. */
export const stubEventWrites = () => {
  const fanOutEvent = vi.fn(async () => undefined)
  const fanOutEvents = vi.fn(async () => undefined)
  vi.stubGlobal('recordEvent', apiEvents.recordEvent)
  vi.stubGlobal('fanOutEvent', fanOutEvent)
  vi.stubGlobal('fanOutEvents', fanOutEvents)
  return { fanOutEvent, fanOutEvents }
}
