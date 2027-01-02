/** What came later for the case of a run (docs/agents/came-again.md), on a card: whoever answers there reads it as on the page. */
import type { AskCard } from '@nexgile/agent-runtime/channels'
import { insideOf, nameOf, wayOf } from '@nexgile/agent-spec/values'
import { written } from '@nexgile/agent-spec/signs'
import type { CameAgain } from '../../runs/came-again.ts'
import type { CardWriter } from './values.ts'

export function cameOnCard(news: CameAgain | null, writer: CardWriter): Pick<AskCard, 'rows' | 'notes'> {
  if (news === null) return { rows: [], notes: [] }
  const say = writer.say.bind(writer)
  const { last: { at, differs, hasMore }, fields } = news
  const isSame = differs?.length === 0
  return {
    rows: (differs ?? []).map((one) => {
      const inside = insideOf(wayOf(one.path), fields)
      const side = (is: 'before' | 'now'): string => (Object.hasOwn(one, is) ? writer.line(one[is], inside) : say('not_there'))
      return { name: say('different_came', { name: written(nameOf(wayOf(one.path), fields)) }), value: say('from_to', { before: side('before'), now: side('now') }) }
    }),
    notes: [say(isSame ? 'came_again_same' : 'came_again', { at: writer.moment(at) }), ...(hasMore ? [say('more_changed')] : [])],
  }
}

/** With another one of these, nobody answers with what they have seen before. */
export const aboutNews = (news: CameAgain | null): unknown[] => (news === null ? [] : [[news.came, news.last.differs]])
