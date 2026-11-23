import { describe, expect, it } from 'vitest'

import appConfig from '../../app/app.config'

describe('primary action color', () => {
  it('paints solid primary buttons with the action token instead of the brand hue', () => {
    const solid = appConfig.ui.button.compoundVariants.find(
      (variant) => 'color' in variant && variant.color === 'primary' && variant.variant === 'solid',
    )
    expect(solid?.class).toContain('bg-action')
    expect(solid?.class).toContain('hover:bg-action/85')
  })
})
