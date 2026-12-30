/**
 * SWI-2 (#2272): the systems whose connection is tried by itself, and the switch of each. They stand apart from the routes of the try
 * (specs-connection-tries.ts), because the shell of the web app asks for them on every page and needs nothing else of these.
 */
import type { FlagKey } from './flags.ts'

/**
 * What is tried by itself, because it needs an account of its own. The word is the one that the connection has elsewhere
 * (`KNOWLEDGE_CONNECTION_KINDS`), where it is one. The order of the page.
 */
export const TRY_PLACES = ['teams_meetings', 'zoom_meetings', 'google_meet', 'recordings', 'mail', 'slack', 'teams', 'sharepoint', 'google_drive', 'notion', 'confluence_cloud', 'confluence_datacenter'] as const
export type TryPlace = (typeof TRY_PLACES)[number]
export const isTryPlace = (kind: string): kind is TryPlace => (TRY_PLACES as readonly string[]).includes(kind)

/** The switch that each place stands behind. A place is opened by itself: that Teams was tried opens nothing for Zoom. */
export const TRY_SWITCHES = {
  teams_meetings: 'specs.arriving_meetings',
  zoom_meetings: 'specs.arriving_meetings',
  google_meet: 'specs.arriving_meetings',
  recordings: 'specs.knowledge_recordings',
  mail: 'specs.knowledge_mail',
  slack: 'specs.knowledge_threads',
  teams: 'specs.knowledge_threads',
  sharepoint: 'specs.knowledge_connected_sources',
  google_drive: 'specs.knowledge_connected_sources',
  notion: 'specs.knowledge_connected_sources',
  confluence_cloud: 'specs.knowledge_connected_sources',
  confluence_datacenter: 'specs.knowledge_connected_sources',
} as const satisfies Record<TryPlace, FlagKey>
export type TrySwitch = (typeof TRY_SWITCHES)[TryPlace]
/** What `flags.org` says of one place, beside its switch: `specs.arriving_meetings.zoom_meetings`. */
export const tryPlaceKey = (place: TryPlace): string => `${TRY_SWITCHES[place]}.${place}`
