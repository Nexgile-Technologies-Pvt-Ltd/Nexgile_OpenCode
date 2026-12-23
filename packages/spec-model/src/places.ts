/**
 * RPL-7: where each feature of a product is live (docs/specs/places.md): in which country, for which customer or at
 * which site. A place that nobody said anything about has the feature not yet, so only the other states are stored.
 *
 * While an old system and a new one run side by side, the state says which of them counts for somebody in that place:
 * live means the new one, a pilot means both, and everything else the old one. The page, the search and the agent's tools all
 * ask `usedIn`, so they never disagree.
 *
 * `cellAfterStep` says what a transition step that is over (RPL-3) means for a feature in the places of the step.
 *
 * Pure and browser-safe.
 */
import type { TransitionUse } from './transition.ts';

export const PLACE_STATES = ['not_yet', 'pilot', 'live', 'off', 'not_planned'] as const;
/** `off`: it was live there and is not any more. `not_planned`: it will not come to this place. */
export type PlaceState = (typeof PLACE_STATES)[number];

export interface PlaceCell {
  state: PlaceState;
  /** `YYYY-MM-DD`: live since, off since, in pilot since. */
  since: string | null;
}
export const NOT_YET: PlaceCell = { state: 'not_yet', since: null };

/** Live and off need the day they began; a pilot may have one; the other two have none. */
export const PLACE_DAY: Readonly<Record<PlaceState, 'needed' | 'possible' | 'none'>> = { not_yet: 'none', pilot: 'possible', live: 'needed', off: 'needed', not_planned: 'none' };

export const samePlaceCell = (a: PlaceCell, b: PlaceCell): boolean => a.state === b.state && a.since === b.since;

/** Which system counts for somebody in a place where the feature has this state. */
export const usedIn = (state: PlaceState): 'new' | 'both' | 'old' => (state === 'live' ? 'new' : state === 'pilot' ? 'both' : 'old');

/**
 * What a step that is over says about a feature of the new system in one of the step's places, or null when that is
 * nothing new. `uses`: where people use each of the old features it stands for, once the step is over.
 *
 * All of them in the new system: it is live since that day. Some, or for some groups: a pilot. None: what was live or in pilot there
 * is off. A step never takes a feature that is live back to a pilot.
 */
export function cellAfterStep(uses: readonly TransitionUse[], doneOn: string, now: PlaceCell): PlaceCell | null {
  if (uses.length === 0) return null;
  if (uses.every((u) => u === 'new')) return now.state === 'live' ? null : { state: 'live', since: doneOn };
  if (uses.some((u) => u === 'new' || u === 'both')) return now.state === 'live' || now.state === 'pilot' ? null : { state: 'pilot', since: doneOn };
  return now.state === 'live' || now.state === 'pilot' ? { state: 'off', since: doneOn } : null;
}
