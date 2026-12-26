/**
 * What the computer that chats run on lets a source reach (#1184). A cloud runner takes folders of its workspace only and
 * goes out through the organisation's network rules; it says so here when it starts, and `source_test` tells the agent
 * in the same words as the app's own screens. On a person's computer nothing is set: every folder and host may be used.
 */
export interface SourcePlace {
  /** Why a folder source may not be at `path`, in words; null when it may. */
  refusesFolder?: (path: string) => Promise<string | null>
  /**
   * Why the network refuses `host` (`name` or `name:port`); null when it does not. The organisation can allow a `host`; no
   * setting opens another `port` than 80 and 443, or an IP `address`.
   */
  refusesHost?: (host: string) => 'host' | 'port' | 'address' | 'workspace' | null
}

let place: SourcePlace = {}

export function setSourcePlace(next: SourcePlace): void {
  place = next
}

export function sourcePlace(): SourcePlace {
  return place
}
