/** The words that people have put on a run, by which they find it again. Everybody with a role of the Runtime puts some on it and takes them off. */
import { useEffect, useId, useState, type FormEvent } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'

const LONGEST = 50

interface Change {
  tag: string
  isAdded: boolean
}

export interface RunTagsProps {
  area: AreaOfMe
  known: Shown<Answer<'runs.get'>>
}

export function RunTags({ area, known }: RunTagsProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const [written, setWritten] = useState('')
  const [state, setState] = useState<{ change: Change; failure: Lost | ApiError | null } | null>(null)
  const { data: run, at, refresh } = known
  const tags = run?.facts?.tags
  const failure = state?.failure ?? null
  const done = ({ tag, isAdded }: Change): void => {
    setState(null)
    if (isAdded) setWritten('')
    voice.say(t(isAdded ? 'runs.tags.added' : 'runs.tags.removed', { tag: visible(tag) }))
  }
  // the answer got lost, and the run says that it was done after all
  const wasDone = state !== null && failure instanceof Lost && isHeard(at, failure.since) && tags?.includes(state.change.tag) === state.change.isAdded
  useEffect(() => {
    if (wasDone) done(state.change)
  }, [wasDone])
  if (!run || !tags || !maySee({ needs: 'runs.tag' }, area.roles)) return null
  const send = async (change: Change): Promise<void> => {
    setState({ change, failure: null })
    try {
      await client('runs.tag', { params: { area: area.id, run: run.id }, body: change.isAdded ? { add: [change.tag] } : { remove: [change.tag] } })
      await refresh()
      done(change)
    } catch (error) {
      setState({ change, failure: failureOf(error) })
      void refresh()
    }
  }
  const isSending = state !== null && failure === null
  const add = (event: FormEvent): void => {
    event.preventDefault()
    const tag = written.trim()
    if (tag !== '' && !isSending) void send({ tag, isAdded: true })
  }
  return (
    <section aria-labelledby={id} className="mt-4 max-w-3xl text-label">
      <h2 id={id} className="mb-1 text-secondary">
        {t('runs.tags')}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <ul className="contents">
          {tags.map((tag) => (
            <li key={tag} className="inline-flex max-w-full items-center rounded-full bg-fill-selected ps-3">
              <span className="min-w-0 truncate">{visible(tag)}</span>
              <button type="button" aria-label={t('runs.tags.remove', { tag: visible(tag) })} disabled={isSending} onClick={() => void send({ tag, isAdded: false })} className="grid size-8 shrink-0 place-items-center rounded-full pointer-coarse:size-11 enabled:hover:bg-fill-hover">
                <span aria-hidden>×</span>
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="flex min-w-0 items-center gap-2">
          <input value={written} maxLength={LONGEST} autoComplete="off" aria-label={t('runs.tags.new')} placeholder={t('runs.tags.new')} onChange={(event) => setWritten(event.target.value)} className={`${FIELD} max-w-48`} />
          <Button type="submit" disabled={isSending} className="shrink-0">
            {t('runs.tags.add')}
          </Button>
        </form>
      </div>
      <div role="alert" className="mt-2 empty:hidden">
        {failure instanceof Lost && <NoAnswer text="runs.tags.unsure" at={at} lost={failure} />}
        {failure instanceof ApiError && failure.reason === 'too_many_tags' && <Notice kind="bad">{t('runs.tags.tooMany')}</Notice>}
      </div>
      {failure instanceof ApiError && failure.reason !== 'too_many_tags' && <ErrorNotice error={failure} />}
    </section>
  )
}
