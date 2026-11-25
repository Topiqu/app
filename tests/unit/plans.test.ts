import { describe, expect, it } from 'vitest'
import {
  getUpgradeTarget,
  getUpgradeTargets,
  hasAiPlan,
  manualBillingPlan,
  planName,
  upgradeCopyKey,
} from '~~/shared/utils/plans'

describe('plan upgrade ladder', () => {
  it('walks BASIC → STARTER → PRO → PREMIUM and stops at the top', () => {
    expect(getUpgradeTarget('BASIC')).toBe('STARTER')
    expect(getUpgradeTarget('STARTER')).toBe('PRO')
    expect(getUpgradeTarget('PRO')).toBe('PREMIUM')
    expect(getUpgradeTarget('PREMIUM')).toBeNull()
  })

  it('never offers an upgrade to CUSTOM or to a site without a plan', () => {
    expect(getUpgradeTarget('CUSTOM')).toBeNull()
    expect(getUpgradeTarget(null)).toBeNull()
    expect(getUpgradeTarget(undefined)).toBeNull()
  })

  it('hides the checkout upgrade for active subscribers — those go through the Stripe portal for correct proration', () => {
    expect(getUpgradeTarget('BASIC', true)).toBeNull()
    expect(getUpgradeTarget('STARTER', true)).toBeNull()
    expect(getUpgradeTarget('PRO', true)).toBeNull()
  })

  it('gives hand-provisioned paid plans a permanent contract so their AI budget is funded', () => {
    expect(manualBillingPlan('STARTER')).toBe('PERMANENT')
    expect(manualBillingPlan('PRO')).toBe('PERMANENT')
    expect(manualBillingPlan('PREMIUM')).toBe('PERMANENT')
    expect(manualBillingPlan('BASIC')).toBeUndefined()
    expect(manualBillingPlan('CUSTOM')).toBeUndefined()
  })

  it('names plans as the pricing page does', () => {
    expect(planName('BASIC')).toBe('Free')
    expect(planName('STARTER')).toBe('Starter')
    expect(planName('PREMIUM')).toBe('Premium')
    expect(planName('UNKNOWN')).toBe('UNKNOWN')
  })

  it('offers every plan above the current one, cheapest first', () => {
    expect(getUpgradeTargets('BASIC')).toEqual(['STARTER', 'PRO', 'PREMIUM'])
    expect(getUpgradeTargets('STARTER')).toEqual(['PRO', 'PREMIUM'])
    expect(getUpgradeTargets('PRO')).toEqual(['PREMIUM'])
    expect(getUpgradeTargets('PREMIUM')).toEqual([])
    expect(getUpgradeTargets('CUSTOM')).toEqual([])
    expect(getUpgradeTargets('BASIC', true)).toEqual([])
  })

  it('counts every paid plan as AI-capable and BASIC as not', () => {
    expect(['STARTER', 'PRO', 'PREMIUM', 'CUSTOM'].every((plan) => hasAiPlan(plan))).toBe(true)
    expect(hasAiPlan('BASIC')).toBe(false)
    expect(hasAiPlan(null)).toBe(false)
  })

  it('pitches each upgrade target with its own copy', () => {
    expect(getUpgradeTargets('BASIC').map(upgradeCopyKey)).toEqual(['toStarter', 'toPro', 'toPremium'])
  })
})
