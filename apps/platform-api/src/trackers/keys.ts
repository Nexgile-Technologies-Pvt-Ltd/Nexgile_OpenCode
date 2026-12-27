/** JSY-4: the keys of tickets as people say them, and as a copy has them. */
import type { TrackerConnectionKind } from '@nexgile/platform-client'

export interface KeyedTracker {
  kind: TrackerConnectionKind
  /** Of its project: `SHOP` in Jira, `Shop` in Azure DevOps, `shop` in GitHub, `contoso/shop` in GitLab. */
  key: string
}

/** `14`, `#14`, `shop#14`, `contoso/shop#14`, `contoso&5`: a number, and before it the place that counts it. */
const NUMBERED = /^(?:([^\s#&]*)([#&]))?(\d{1,15})$/

/** Whether this is the key of a tracker that numbers its tickets, and not one of Jira. */
export const isNumbered = (said: string): boolean => NUMBERED.test(said.trim())
export const numbersTickets = (kind: TrackerConnectionKind): boolean => kind !== 'jira_cloud' && kind !== 'jira_datacenter'

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * The key as the copy has it, of what a person or an agent says: a number alone is one of the copied project, and its place
 * may be said short (`shop#14` for `contoso/shop#14`), long, and in any case. What cannot be of this project stays as it is.
 */
export function ticketKeyIn(tracker: KeyedTracker, said: string): string {
  const text = said.trim()
  if (!numbersTickets(tracker.kind)) return text.toUpperCase()
  const [, place = '', mark = '#', number] = NUMBERED.exec(text) ?? []
  if (number === undefined) return text
  if (tracker.kind === 'azure_devops') return place === '' && mark === '#' ? `#${number}` : text
  const path = tracker.key.split('/')
  if (mark === '&') {
    // an epic belongs to a group above the project: `contoso&5`; without a name, to the one right above
    const groups = path.slice(0, -1).map((_, n) => path.slice(0, n + 1).join('/'))
    const group = place === '' ? groups.at(-1) : groups.find((g) => same(g, place))
    return group === undefined ? text : `${group}&${number}`
  }
  // with more in front, as GitHub names an issue of another repository (`contoso/shop#14`), or an address on a server in a folder does
  const [project, named] = [tracker.key.toLowerCase(), place.toLowerCase()]
  return named === '' || named === project || project.endsWith(`/${named}`) || named.endsWith(`/${project}`) ? `${tracker.key}#${number}` : text
}
