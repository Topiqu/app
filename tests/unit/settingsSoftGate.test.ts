import { describe, expect, it } from 'vitest'

import { buildClientSettingsForm, buildClientSettingsPatch } from '../../app/utils/buildClientSettingsForm'

describe('Basic settings soft gate', () => {
  it('sends a prepared AI author with the settings patch', () => {
    const pristine = buildClientSettingsForm()
    const edited = buildClientSettingsForm()
    edited.aiUser.username = 'Prepared author'
    expect(buildClientSettingsPatch(edited, pristine).aiUser).toEqual(edited.aiUser)
  })
})
