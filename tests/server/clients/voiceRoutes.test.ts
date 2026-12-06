// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { readVoiceProfile, VoiceProfileSchema } from '../../../shared/utils/voiceProfile'

const text = 'Vymyslíme si omajdu, uvaříme jí jednu várku a recepturu rituálně spálíme, abychom ji už neuvařili.'
const other = 'I etiketu jsme poladili tak, že si Small Batch s našima řadovkama nespleteš, kapišto? Tak to má být.'
const stored = {
  samples: [
    { text, source: 'Small Batch' },
    { text: other, source: 'Small Batch' },
  ],
  address: 'INFORMAL',
  register: 'COLLOQUIAL',
  speaker: 'WE',
  ownWords: ['omajdu', 'kapišto'],
  edited: false,
}
const db = { clientSite: { findUnique: vi.fn(), update: vi.fn() } }
const scope = vi.fn()
let body: unknown
let get: typeof import('../../../server/api/clients/voice.get').default
let put: typeof import('../../../server/api/clients/voice.put').default
let remove: typeof import('../../../server/api/clients/voice.delete').default

beforeAll(async () => {
  vi.stubGlobal('defineEventHandler', (run: unknown) => run)
  get = (await import('../../../server/api/clients/voice.get')).default
  put = (await import('../../../server/api/clients/voice.put')).default
  remove = (await import('../../../server/api/clients/voice.delete')).default
})
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('requireDb', async () => ({ user: { id: 'user-1', clientSiteId: 'site-1' }, db }))
  vi.stubGlobal('requireTenantScope', scope)
  vi.stubGlobal('readValidatedBody', async (_event: unknown, parse: (value: unknown) => unknown) => parse(body))
  vi.stubGlobal('readVoiceProfile', readVoiceProfile)
  vi.stubGlobal('VoiceProfileSchema', VoiceProfileSchema)
  vi.stubGlobal('toDatabaseJson', (value: unknown) => value)
  vi.stubGlobal('logAction', vi.fn())
  db.clientSite.findUnique.mockResolvedValue({ voiceProfile: stored })
})
afterEach(() => vi.unstubAllGlobals())

describe('voice profile settings', () => {
  it("reads the session's own blog and needs the settings scope", async () => {
    expect(await get({} as never)).toMatchObject({ edited: false, profile: { address: 'INFORMAL' } })
    expect(scope).toHaveBeenCalledWith({}, 'TENANT_SETTINGS', 'site-1')
    expect(db.clientSite.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'site-1' } }))
  })

  it("stores the owner's version as edited and drops a coinage whose passage was removed", async () => {
    body = { samples: [stored.samples[0]], address: 'FORMAL', register: 'STANDARD' }
    const answer = await put({} as never)
    expect(answer).toMatchObject({ edited: true, profile: { address: 'FORMAL', ownWords: ['omajdu'], speaker: 'WE' } })
    expect(db.clientSite.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'site-1' },
        data: { voiceProfile: expect.objectContaining({ edited: true, samples: [stored.samples[0]] }) },
      }),
    )
  })

  it('keeps an emptied profile as the choice not to imitate', async () => {
    body = { samples: [], address: null, register: null }
    expect(await put({} as never)).toEqual({ profile: null, edited: true })
    expect(db.clientSite.update.mock.calls[0]![0].data.voiceProfile).toMatchObject({ edited: true, samples: [] })
  })

  it('rejects a passage too short to show a manner of writing', async () => {
    body = { samples: [{ text: 'Krátké.', source: '' }], address: null, register: null }
    await expect(put({} as never)).rejects.toThrow()
    expect(db.clientSite.update).not.toHaveBeenCalled()
  })

  it('goes back to automatic so the next article reads the website again', async () => {
    expect(await remove({} as never)).toEqual({ profile: null, edited: false })
    expect(db.clientSite.update.mock.calls[0]![0].data.voiceProfileAt).toBeNull()
  })
})
