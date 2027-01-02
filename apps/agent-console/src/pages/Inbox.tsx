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
import { ApprovalPage } from '../inbox/pages/ApprovalPage.tsx'
import { InboxList } from '../inbox/pages/InboxList.tsx'
import type { InboxPlace } from '../inbox/pages/parts.tsx'
import { QuestionPage } from '../inbox/pages/QuestionPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { areaPath } from '../state/address.ts'
import { useConsole, usePlace, useTexts, useWayOn } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Said } from '../ui/Voice.tsx'
import type { ConsolePageProps } from './index.ts'

/** Loaded when somebody opens it: the inbox itself shows only the way there. */
const UNKNOWN = { path: 'inbox/unknown', load: async () => (await withLateTexts(import('../inbox/pages/UnknownPages.tsx'), 'content.kind', 'files', 'inbox.field', 'inbox.files', 'inbox.lost', 'inbox.no', 'inbox.problem', 'inbox.unknown', 'inbox.values', 'runs.asker', 'runs.fact', 'runs.head', 'runs.problem', 'runs.values')).UnknownPages }

/** Which rules ask people most: for whoever looks after the agents. */
const OFTEN = { path: 'inbox/asked-often', load: async () => (await withLateTexts(import('../inbox/pages/AskedOften.tsx'), 'content.kind', 'inbox.often', 'inbox.why')).AskedOften }

const CLASSES = { path: 'inbox/classes', load: async () => (await withLateTexts(import('../classes/ClassQuestions.tsx'), 'classes', 'shell.nobodyElse')).ClassQuestions }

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
        <InboxList place={place} />
      ) : first === 'classes' ? (
        <OpenPage page={CLASSES} area={area} />
      ) : first === 'asked-often' ? (
        <OpenPage page={OFTEN} place={place} />
      ) : first !== 'unknown' ? (
        <One key={first} place={place} id={first} />
      ) : (
        <OpenPage page={UNKNOWN} place={place} id={second ?? null} />
      )}
    </>
  )
}

/** An approval, or a question: an email says only the number. */
function One({ place, id }: { place: InboxPlace; id: string }) {
  const [isQuestion, setQuestion] = useState(false)
  return isQuestion ? <QuestionPage place={place} id={id} /> : <ApprovalPage place={place} id={id} onNone={() => setQuestion(true)} />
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
