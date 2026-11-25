import { describe, expect, it } from 'vitest'

import { errorToast, fetchErrorMessage } from '../../app/utils/fetchErrorMessage'

describe('fetchErrorMessage', () => {
  it('prefers what the server said', () => {
    expect(fetchErrorMessage({ data: { message: 'K tomuto nemáte oprávnění.' } }, 'Uložení selhalo')).toBe(
      'K tomuto nemáte oprávnění.',
    )
  })

  it('falls back when there is no response, no message or only Nitro\'s "Server Error"', () => {
    expect(fetchErrorMessage(new TypeError('Failed to fetch'), 'Uložení selhalo')).toBe('Uložení selhalo')
    expect(fetchErrorMessage({ data: { message: '' } }, 'Uložení selhalo')).toBe('Uložení selhalo')
    expect(fetchErrorMessage({ data: { message: 'Server Error' } }, 'Uložení selhalo')).toBe('Uložení selhalo')
    expect(fetchErrorMessage(null, 'Uložení selhalo')).toBe('Uložení selhalo')
  })
})

describe('errorToast', () => {
  it('says what failed in the title and why in the description', () => {
    expect(errorToast({ data: { message: 'Pole „title“ je povinné.' } }, 'Uložení selhalo')).toEqual({
      color: 'error',
      title: 'Uložení selhalo',
      description: 'Pole „title“ je povinné.',
    })
  })

  it('has no description without a reason', () => {
    expect(errorToast({ data: { message: 'Server Error' } }, 'Uložení selhalo').description).toBeUndefined()
  })
})
