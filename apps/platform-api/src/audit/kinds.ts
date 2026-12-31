/**
 * What kind of thing an audit event is, in the few words that a person looks for first (SEE-6): changed, read, signed in, released, rights, taken out,
 * refused. The overview counts by it, and the list and the export can be asked for one alone. It follows from the name of the action, so that no event has
 * to say it: `overview/__tests__/parts.test.ts` checks that each action of the catalogue has one, and a new one is a change unless a line here says something else.
 */
import { AUDIT_KINDS, type AuditKind } from '@nexgile/platform-client'
import { AUDIT_ACTIONS } from './catalogue.ts'

/** The first rule that fits counts. */
const RULES: ReadonlyArray<readonly [kind: AuditKind, fits: RegExp]> = [
  ['refused', /^(authz\.denied|quota\.exceeded|cowork_thread\.refused|workspace\.work_refused)$/],
  ['taken_out', /[._](exported|export_failed|downloaded|download_url_issued)$|^privacy\.export|^studio\.(hosted\.(export|keys)_taken|rules\.report_saved)$|^audit\.overview_saved$/],
  ['signed_in', /^auth\.(sign_|sso\.|session\.)|^user\.(created|disabled)$|^sso\.break_glass_used$|^oauth\.(consent_|refresh_)/],
  ['read', /\.(viewed|listed|read|looked|tool_called)$|_(read|looked|viewed)$|^(preview\.opened|billing\.portal_opened|studio\.part\.opened)$/],
  ['rights', /^(member|invitation|join_request|role_request|guest|api_token|sso|directory|repository|oauth)\.|^auth\.api_token_|^org\.transferred$|^machine\.person_/],
  ['rights', /^workspace\.(access_|transferred$|owner_)|^studio\.(access|group|giving)\.|^studio\.unit\.(given|taken_away)$|^studio\.(skill\.shared|hosted\.help_(opened|ended))$/],
  ['rights', /^specs\.(guest|private_area|member|area_member)\.|^specs\.(document|view|agent_chat)\.(un)?shared$|^specs\.knowledge\.source_(shared|readers_set)$/],
  ['released', /^studio\.(release|entry|given)\.|^studio\.(store\.(put_in|used)|trial\.release_\w+|runtime\.(placed|ordered))$|^specs\.(release|programme_release|release_policy|release_fixes|cutover)\.|^specs\.version\.named$/],
  ['released', /\.published$/],
]

const known = new Map<string, AuditKind>(Object.keys(AUDIT_ACTIONS).map((action) => [action, RULES.find(([, fits]) => fits.test(action))?.[0] ?? 'changed']))

/** `other`: an action that this version does not know, such as one that a newer version wrote before somebody went back. */
export const kindOf = (action: string): AuditKind => known.get(action) ?? 'other'

const byKind = new Map<AuditKind, readonly string[]>(AUDIT_KINDS.map((kind) => [kind, [...known].flatMap(([action, of]) => (of === kind ? [action] : []))]))

/** How a query asks for the events of a kind: one of `actions`, or for `other` none of them. */
export function actionsOfKind(kind: AuditKind): { actions: readonly string[]; isNone: boolean } {
  return kind === 'other' ? { actions: [...known.keys()], isNone: true } : { actions: byKind.get(kind)!, isNone: false }
}
