/** The rules for messages (CTL-13) as a page holds them: read again each minute, and at once what the person changed here. */
import { useCallback, useRef } from 'react'
import type { MessageRuleList, MessageRuleMade } from '@nexgile/platform-client'
import { platform } from '../../../shell/platform'
import { useLoaded } from '../../components/use-loaded'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'

/** `?rule=<id>` of the page: its record begins with what this rule found. */
export const RULE_ASKED = 'rule'
/** What somebody else changed, and the numbers of the week, show without a reload. */
const REFRESH_MS = 60_000

/** Without `isOn` nothing is asked for, and there is none. */
export function useMessageRules(orgId: string, isOn = true) {
  const { state, reload, refresh, set } = useLoaded<MessageRuleList | null>(`message-rules:${orgId}:${isOn}`, () => isOn ? platform.call('messageRules.get', { params: { orgId } }) : Promise.resolve(null))
  usePeriodicRefresh(refresh, REFRESH_MS)
  const list = state.status === 'ready' ? state.data : null
  const latest = useRef(list)
  latest.current = list
  /** `set` drops an answer that is still on its way: it may be older than what was saved. */
  const change = useCallback((next: (list: MessageRuleList) => MessageRuleList) => { if (latest.current) set(next(latest.current)) }, [set])
  return {
    state,
    list,
    reload,
    refresh,
    /** Another one for each change of the rules. */
    rulesAre: list ? [list.forAll.version, ...list.items.map(({ id, version }) => `${id}:${version}`)].join() : '',
    onRule: ({ rule }: MessageRuleMade) => change((list) => ({ ...list, items: list.items.some(({ id }) => id === rule.id) ? list.items.map((one) => (one.id === rule.id ? rule : one)) : [...list.items, rule] })),
    onGone: (ruleId: string) => change((list) => ({ ...list, items: list.items.filter(({ id }) => id !== ruleId) })),
    onForAll: (forAll: MessageRuleList['forAll']) => change((list) => ({ ...list, forAll })),
  }
}
