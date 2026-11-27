import type { ClientPlan } from '../../generated/zenstack/models'

/** Seats each self-serve plan includes; more are bought one by one at `CUSTOM_MEMBER_CENTS`. */
export const INCLUDED_TEAM_SEATS = { BASIC: 1, STARTER: 1, PRO: 2, PREMIUM: 3 } as const

/** Null CUSTOM capacity is reserved for existing individually contracted blogs. */
export const teamSeatLimit = (plan: ClientPlan, paidTeamSeats: number | null = null): number | null => {
  if (plan === 'CUSTOM') return paidTeamSeats
  if (plan === 'BASIC') return INCLUDED_TEAM_SEATS.BASIC
  return Math.max(INCLUDED_TEAM_SEATS[plan], paidTeamSeats ?? 0)
}
