/** The third depth: every event as it stands in the record, with what went in and came out, the models and their tokens. */
import { useState } from 'react'
import { GivenFiles } from '../../inbox/pages/GivenFiles.tsx'
import { useTexts } from '../../state/console.tsx'
import type { RunIndex } from '../run-index.ts'
import { sentenceOf } from '../sentence.ts'
import type { RunEventView } from '../types.ts'
import type { Words } from '../words.ts'
import { ButtonLink } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/FormField.tsx'
import { LongList } from './LongList.tsx'

/** `fileOf`: the address of one event with all of its values, by its number. */
export function EventsView({ events, index, words, fileOf }: { events: readonly RunEventView[]; index: RunIndex; words: Words; fileOf: (number: number) => string }) {
  return (
    <LongList items={events} keyOf={({ number }) => number} className="max-w-5xl divide-y divide-subtle rounded-lg border bg-paper">
      {(view) => (
        <li className="list-none">
          <Event view={view} file={fileOf(view.number)} text={sentenceOf(view, index, words).text} at={words.times.moment(view.at)} accessKey={view.actor.kind === 'agent' && view.actor.key !== undefined ? words.accessKey(view.actor.key) : null} />
        </li>
      )}
    </LongList>
  )
}

/** `accessKey`: the name of the key of the call, for an event of an agent of another kit. */
function Event({ view, file, text, at, accessKey }: { view: RunEventView; file: string; text: string; at: string; accessKey: string | null }) {
  const { t, language } = useTexts()
  const [isOpen, setOpen] = useState(false)
  const { number, actor, event, values, bytes = 0 } = view
  const whole = isOpen ? JSON.stringify(event, null, 2) : ''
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
            {values !== 'shown' && ` · ${t(`runs.values.${values}`, { size: sizeOf(language, bytes) })}`}
          </p>
          {values === 'too_large' && (
            // a browser stands still for seconds over so much text, and nobody reads it there
            <ButtonLink href={file} download={`event-${number}.json`} className="mt-2">
              {t('runs.values.file')}
            </ButtonLink>
          )}
          <pre tabIndex={0} aria-label={t('runs.event.whole')} className="mt-1 max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-mono-ui whitespace-pre-wrap">
            {whole}
          </pre>
          <GivenFiles text={whole} />
        </div>
      )}
    </details>
  )
}
