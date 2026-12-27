/**
 * How many invitations one organisation sends (OPS-13: 100 a day or stricter). An organisation is made in a minute by
 * anybody, so what each of them may send is small. One that its plan gives more seats than that (an operator's or a
 * payment's doing) invites a department on one morning.
 */

/** Invitations of members (created or sent again) of one organisation in an hour and in a day, counted after the check of the caller's rights. */
export const INVITATIONS_PER_ORG_HOUR = 50
export const INVITATIONS_PER_ORG_DAY = 100
/** The seats that count for an organisation whose plan sets no limit. */
const SEATS_WITHOUT_LIMIT = 5_000

/** As many people in an hour as the plan gives seats beyond the deployment's default, and each of them a second time that day. */
export function invitationsAllowed(seats: number | null, defaultSeats: number): { hour: number; day: number } {
  const given = seats === null ? SEATS_WITHOUT_LIMIT : seats > defaultSeats ? seats : 0
  return { hour: Math.max(INVITATIONS_PER_ORG_HOUR, given), day: Math.max(INVITATIONS_PER_ORG_DAY, 2 * given) }
}
