/**
 * The two kinds of place a person works in (ADR 0014), as the shell names and orders them:
 *
 * - their personal space: theirs alone (`personal` on the membership), shown first, by the word for it in the
 *   person's language and never by its stored name, with "Only you" where an organisation shows a role;
 * - their organisations: shared with the people in them, by name, each with the person's role.
 *
 * The person themself (their own name) is neither: it belongs to the account page, and `/welcome` asks for it
 * before anything about a space.
 */
export interface SpaceLike {
  name: string
  slug: string
  /** Set on a personal space. The platform sends `true` or leaves it out; a page's own state may hold a boolean. */
  personal?: boolean
}

/** The i18n key of the word for a personal space ("Personal"). */
export const PERSONAL_SPACE_NAME_KEY = 'web.orgs.personal.name'
/** The i18n key of what stands where an organisation shows a role ("Only you"). */
export const PERSONAL_SPACE_ONLY_YOU_KEY = 'web.orgs.personal.onlyYou'

/** The name a page shows for a space: the word for a personal space, else the organisation's own name. */
export function spaceName(space: Pick<SpaceLike, 'name' | 'personal'>, t: (key: string) => string): string {
  return space.personal ? t(PERSONAL_SPACE_NAME_KEY) : space.name
}

/** The person's personal space, if they have one. */
export function personalSpaceOf<M extends SpaceLike>(memberships: readonly M[]): M | undefined {
  return memberships.find(m => m.personal === true)
}

/** The person's organisations (everything but their personal space), in the order the platform gave them (by name). */
export function organisationsOf<M extends SpaceLike>(memberships: readonly M[]): M[] {
  return memberships.filter(m => m.personal !== true)
}

/** What `/welcome` shows first (see `pages/WelcomePage.tsx`). */
export type WelcomeStep =
  /** The person has no name yet: asked alone, before anything about a space. */
  | 'you'
  /** They have a name and no space: the choice between a personal space and an organisation. */
  | 'where'
  /** They have at least one space: the list, and what they can still add. */
  | 'spaces'

export function welcomeStep(session: { user: { displayName: string | null }; memberships: readonly unknown[] }): WelcomeStep {
  if (!session.user.displayName?.trim()) return 'you'
  return session.memberships.length === 0 ? 'where' : 'spaces'
}
