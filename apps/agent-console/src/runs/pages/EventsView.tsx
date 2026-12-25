/** The third depth: every event as it stands in the record, with what went in and came out, the models and their tokens. */
import { useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import type { RunIndex } from '../run-index.ts'
import { sentenceOf } from '../sentence.ts'
import type { RunEventView } from '../types.ts'
import type { Words } from '../words.ts'
import { LongList } from './LongList.tsx'

export function EventsView({ events, index, words }: { events: readonly RunEventView[]; index: RunIndex; words: Words }) {
  return (
    <LongList items={events} keyOf={({ number }) => number} className="max-w-5xl divide-y divide-subtle rounded-lg border bg-paper">
      {(view) => (
        <li className="list-none">
          <Event view={view} text={sentenceOf(view, index, words).text} at={words.times.moment(view.at)} accessKey={view.actor.kind === 'agent' && view.actor.key !== undefined ? words.accessKey(view.actor.key) : null} />
        </li>
      )}
    </LongList>
  )
}

/** `accessKey`: the name of the key of the call, for an event of an agent of another kit. */
function Event({ view, text, at, accessKey }: { view: RunEventView; text: string; at: string; accessKey: string | null }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  const { number, actor, event, values } = view
  return (
    <details onToggle={(browserEvent) => setOpen(browserEvent.currentTarget.open)}>
      <summary className="flex cursor-pointer flex-wrap gap-x-3 px-4 py-2 text-label hover:bg-fill-hover">
        <span className="text-secondary tabular-nums">{number}</span>
        <time dateTime={view.at} className="text-secondary tabular-nums">
          {at}
        </time>
        <span className="min-w-0 flex-1 basis-64 break-words">{text}</span>
        <code className="font-mono text-mono-ui text-secondary">{event.type === 'newer' ? event.wrote.type : event.type}</code>
      </summary>
      {isOpen && (
        <div className="px-4 pb-3 text-label">
          <p className="text-secondary">
            {t('runs.event.by', { actor: actor.kind === 'system' ? 'system' : `${actor.kind} ${actor.id}` })}
            {actor.kind === 'agent' && actor.calledBy !== undefined && ` · ${t('runs.event.askedBy', { agent: actor.calledBy })}`}
            {accessKey !== null && ` · ${t('runs.event.withKey', { key: accessKey })}`}
            {values !== 'shown' && ` · ${t(`runs.values.${values}`)}`}
          </p>
          <pre tabIndex={0} aria-label={t('runs.event.whole')} className="mt-1 max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-mono-ui whitespace-pre-wrap">
            {JSON.stringify(event, null, 2)}
          </pre>
        </div>
      )}
    </details>
  )
}
