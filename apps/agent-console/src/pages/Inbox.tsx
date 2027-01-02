/**
 * `areas/<area>/inbox`: what waits for the person. `inbox/<id>`: one approval or one question; emails point there. `inbox/unknown` and
 * `inbox/unknown/<attempt>`: results that nobody knows. `inbox/asked-often`: which rules ask people most. `inbox/classes`: who wants a lower class of information for a case (docs/agents/console.md).
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useRef, useState } from 'react'
import type { Client } from '../api/client.ts'
import { withLateTexts } from '../i18n/index.ts'
import { pace, TOO_FAST } from '../inbox/pace.ts'
import { EVERYTHING, filterOf, queryOf, searchOf, type Filter } from '../inbox/filter.ts'
import type { InboxPlace } from '../inbox/pages/parts.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { areaPath } from '../state/address.ts'
import { useConsole, usePlace, useTexts, useWayOn } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Said } from '../ui/Voice.tsx'
import type { ConsolePageProps } from './index.ts'

/** Most people begin with the list, and who comes out of an email begins with one request. Neither waits for the code of the other, and both are there soon after. */
const LIST = { path: 'inbox/list', load: async () => (await withLateTexts(import('../inbox/pages/InboxList.tsx'), 'away', 'content.kind', 'elsewhere', 'inbox.list', 'inbox.when')).InboxList }
const ONE = { path: 'inbox/one', load: async () => (await withLateTexts(import('../inbox/pages/One.tsx'), 'content.kind', 'files', 'inbox.agent', 'inbox.ask', 'inbox.changes', 'inbox.data', 'inbox.decide', 'inbox.done', 'inbox.earlier', 'inbox.field', 'inbox.files', 'inbox.hand', 'inbox.limit', 'inbox.lost', 'inbox.no', 'inbox.now', 'inbox.problem', 'inbox.question', 'inbox.said', 'inbox.sentences', 'inbox.sight', 'inbox.state', 'inbox.values', 'inbox.what', 'inbox.when', 'inbox.why', 'runs.head', 'unsure')).One }

/** Loaded when somebody opens it: the inbox itself shows only the way there. */
const UNKNOWN = { path: 'inbox/unknown', load: async () => (await withLateTexts(import('../inbox/pages/UnknownPages.tsx'), 'content.kind', 'files', 'inbox.files', 'inbox.lost', 'inbox.unknown', 'inbox.values', 'otherwise.how', 'runs.asker', 'runs.fact', 'runs.head', 'runs.problem', 'runs.values')).UnknownPages }

/** Which rules ask people most: for whoever looks after the agents. */
const OFTEN = { path: 'inbox/asked-often', load: async () => (await withLateTexts(import('../inbox/pages/AskedOften.tsx'), 'content.kind', 'inbox.often', 'inbox.why')).AskedOften }

const CLASSES = { path: 'inbox/classes', load: async () => (await withLateTexts(import('../classes/ClassQuestions.tsx'), 'classes', 'shell.nobodyElse')).ClassQuestions }

/** The code of the other one too, when nobody waits for it any more: a request opens at a press, also when the line is gone by then. */
const otherToo = (): void => void setTimeout(() => void Promise.allSettled([LIST.load(), ONE.load()]), 1_000)

export function Inbox({ area, me, rest }: ConsolePageProps) {
  const { t } = useTexts()
  const { address, client } = useConsole()
  usePlace()
  const leadOn = useWayOn()
  const [first, second] = rest
  /** A sentence about the last one, on the page that opened after it. It is gone when the person goes on. */
  const [said, setSaid] = useState<{ at: string; text: string; isFast: boolean } | null>(null)
  const filter = filterOf(address.query())
  const here = rest.join('/')
  const nowAt = useRef(here)
  nowAt.current = here
  const place: InboxPlace = {
    area,
    me,
    search: searchOf(filter),
    async goOn(text, done) {
      const next = await nextOf(client, area.id, filter, done).catch(() => null)
      const isLed = leadOn(areaPath(area.id, 'inbox', ...(next ? [next] : [])) + searchOf(filter))
      // whoever reads another one by now stays with it, and hears there what became of the last
      if (isLed) setSaid({ at: next ?? '', text: `${text} ${t(next ? 'inbox.next' : 'inbox.noNext')}`.trim(), isFast: pace.tells() })
      else if (text !== '') setSaid({ at: nowAt.current, text, isFast: pace.tells() })
    },
  }
  return (
    <>
      <Said when={said} className="max-w-3xl">
        {said?.at === here && (
          <div className="mb-4 space-y-3">
            <Notice kind="good">{said.text}</Notice>
            {said.isFast && <OpenPage page={TOO_FAST} area={area} isQuiet />}
          </div>
        )}
      </Said>
      {first === undefined ? (
        <OpenPage page={LIST} place={place} onShown={otherToo} />
      ) : first === 'classes' ? (
        <OpenPage page={CLASSES} area={area} />
      ) : first === 'asked-often' ? (
        <OpenPage page={OFTEN} place={place} />
      ) : first !== 'unknown' ? (
        <OpenPage key={first} page={ONE} place={place} id={first} onShown={otherToo} />
      ) : (
        <OpenPage page={UNKNOWN} place={place} id={second ?? null} />
      )}
    </>
  )
}

/** The first one that this person can do something about, also of those that the filter leaves out when it has no more. */
async function nextOf(client: Client, area: string, filter: Filter, done: readonly string[]): Promise<string | null> {
  for (const one of [filter, EVERYTHING]) {
    const { entries } = await client('inbox.list', { params: { area }, query: queryOf(one, null, serverNow()) })
    // of what goes out later nobody has to do anything. Whoever looks through these goes on to the next of them
    const next = entries.find(({ id, isOwn, hasSaidYes }) => (one.isLater || (!isOwn && !hasSaidYes)) && !done.includes(id))
    if (next) return next.id
  }
  return null
}
