/** Results that nobody knows: something was sent to a business system, and no answer came. A person looks there and says what they saw. */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { nameOfRun } from '../../runs/name.ts'
import { PartOf } from '../../runs/pages/PartOf.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { Said } from '../../ui/Voice.tsx'
import type { Times } from '../../runs/times.ts'
import { placeOf } from '../../runs/words.ts'
import { nameIn } from '../../runs/types.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { howKept } from '../how-kept.ts'
import { rowOfField, valueAt } from '../otherwise.ts'
import { toolName } from '../tool-name.ts'
import type { Unknown } from '../words.ts'
import { Sentences, useNeeded } from './Sentences.tsx'
import { CaseLine, Section, type InboxPlace } from './parts.tsx'
import { SendingNotice } from './SendingNotice.tsx'
import { LongText, One, OutsideBox, Quote, Values } from './Values.tsx'

const EVERY_MS = 10_000
const SAW = ['happened', 'not_happened', 'cannot_tell'] as const

/** One of them, or all. */
export const UnknownPages = ({ place, id }: { place: InboxPlace; id: string | null }) => (id === null ? <UnknownList place={place} /> : <UnknownPage key={id} place={place} id={id} />)

function UnknownList({ place }: { place: InboxPlace }) {
  const { t } = useTexts()
  const known = useAnswer('unknown_results.list', { params: { area: place.area.id } }, { every: EVERY_MS })
  const results = known.data?.results ?? []
  const more = (known.data?.total ?? 0) - results.length
  const times = useTimes(results[0]?.since, results.at(-1)?.since)
  return (
    <Page title={t('inbox.unknown.title')} known={known}>
      <p className="mb-4 max-w-prose">{t('inbox.unknown.intro')}</p>
      {results.length === 0 ? (
        <Notice kind="good">{t('inbox.unknown.none')}</Notice>
      ) : (
        <ul className="max-w-3xl divide-y divide-subtle rounded-lg border bg-paper">
          {results.map(({ id, kind, action, title, since, ...run }) => (
            <li key={id} className="px-4 py-3">
              <Link to={areaPath(place.area.id, 'inbox', 'unknown', id)} className="font-medium break-words underline-offset-2 hover:underline">
                {visible(title ?? action)} · <bdi>{visible(nameOfRun(run))}</bdi>
              </Link>
              <p className="text-label text-secondary">
                {t(`inbox.unknown.kind.${kind}`)} · <time dateTime={since}>{times.moment(since)}</time>
                <PartOf run={run} />
              </p>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <p className="mt-3 max-w-prose">{t('inbox.unknown.further', { count: more })}</p>}
      <p className="mt-6">
        <Link to={areaPath(place.area.id, 'inbox')} className="underline underline-offset-2">
          {t('inbox.toList')}
        </Link>
      </p>
    </Page>
  )
}

function UnknownPage({ place, id }: { place: InboxPlace; id: string }) {
  const { t } = useTexts()
  const known = useAnswer('unknown_results.get', { params: { area: place.area.id, attempt: id } }, { every: EVERY_MS })
  const view = known.data
  const times = useTimes(view?.run.createdAt, view?.system.nextAt ?? view?.system.at ?? undefined)
  return (
    <Page title={view ? t(isKept(view) ? 'inbox.unknown.oneOtherwise' : 'inbox.unknown.one', { action: toolName(view.names, 'action', view.action) }) : t('inbox.unknown.title')} known={known}>
      {view && (
        <div className="max-w-3xl space-y-6">
          <Standing view={view} times={times} />
          <div className="text-label">
            <CaseLine area={place.area} run={view.run} />
          </div>
          <Section title={t('inbox.unknown.sent')}>
            <p className="mb-2 text-label">
              {view.sentAt === null ? t('inbox.unknown.notSure') : t('inbox.unknown.sentAt', { at: times.moment(view.sentAt), count: view.sent })}
              {view.sentKey && (
                <>
                  {' '}
                  {t('inbox.unknown.key')} <code className="font-mono text-mono-ui break-all">{visible(view.sentKey)}</code>
                </>
              )}
            </p>
            {view.values === 'deleted' ? (
              <Notice>{t('runs.values.deleted')}</Notice>
            ) : (
              <OutsideBox source={t('inbox.input.source', { action: toolName(view.names, 'action', view.action) })} note={t('inbox.fromOutside')}>
                <Values value={view.input} fields={view.inputFields} times={times} />
              </OutsideBox>
            )}
          </Section>
          {view.otherwise.length > 0 && view.values !== 'deleted' && <Otherwise view={view} times={times} />}
          <Section title={t('inbox.unknown.system')}>
            <p className="mb-2 text-label">
              {view.system.saidDone ? t('inbox.unknown.saidDone') : view.system.at === null ? t('inbox.unknown.notAsked') : t('inbox.unknown.askedAt', { at: times.moment(view.system.at) })}{' '}
              {view.system.nextAt && t('inbox.unknown.nextAt', { at: times.moment(view.system.nextAt) })}
            </p>
            {view.system.message && (
              <OutsideBox source={t('inbox.unknown.words')}>
                <LongText text={view.system.message} />
              </OutsideBox>
            )}
            {view.system.values === 'other_person' && <Notice>{t('inbox.unknown.other_person', { person: visible(view.system.asPerson ?? ''), code: visible(view.system.code) })}</Notice>}
          </Section>
          {view.looks.length > 0 && (
            <Section title={t('inbox.unknown.looks')}>
              <ul className="space-y-2 text-label">
                {view.looks.map(({ person, at, where, words }, index) => (
                  <li key={index}>
                    <p className="break-words">
                      {t('inbox.unknown.look', { who: visible(person), where: visible(where) })} <span className="text-secondary">{times.moment(at)}</span>
                    </p>
                    <Quote text={words} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <SayWhat place={place} view={view} at={known.at} refresh={known.refresh} />
          {view.state === 'unknown' && <p className="text-label">{t('inbox.unknown.step', { step: visible(nameIn(view.names.steps, placeOf(view.step).id)?.title ?? view.step) })}</p>}
          <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
          <p className="border-t border-subtle pt-4">
            <Link to={areaPath(place.area.id, 'inbox', 'unknown')} className="underline underline-offset-2">
              {t('inbox.unknown.toList')}
            </Link>
          </p>
        </div>
      )}
    </Page>
  )
}

/** What was sent beside what stood there, when the check looked. */
function Otherwise({ view: { otherwise, input, inputFields, system }, times }: { view: Unknown; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  const isTheirs = otherwise.some(({ values }) => values === 'other_person')
  const side = (field: string, value: unknown, isEmpty = true) => (value === null || value === undefined ? <span className="text-secondary">{t(isEmpty ? 'runs.none' : 'inbox.unknown.otherwise.notKept')}</span> : <One row={rowOfField(field, value, inputFields)} times={times} />)
  const columns = [{ id: 'field', name: t('inbox.unknown.otherwise.field'), className: 'w-[18%]' }, { id: 'sent', name: t('inbox.unknown.otherwise.sent') }, ...(isTheirs ? [] : [{ id: 'now', name: t('inbox.unknown.otherwise.now') }]), { id: 'how', name: t('inbox.unknown.otherwise.how') }]
  return (
    <Section title={t('inbox.unknown.otherwise')}>
      <p className="mb-2 text-label">{t('inbox.unknown.otherwise.more')}</p>
      <Table label={t('inbox.unknown.otherwise')} columns={columns}>
        {otherwise.map(({ field, how, by, now }) => (
          <Row key={`${field}/${how}`}>
            <RowName><bdi className="font-medium">{visible(rowOfField(field, now, inputFields).name)}</bdi></RowName>
            <Cell of="sent">{side(field, valueAt(input, field))}</Cell>
            {!isTheirs && <Cell of="now">{side(field, now, how === 'empty')}</Cell>}
            <Cell of="how">{howKept(texts, { how, by })}</Cell>
          </Row>
        ))}
      </Table>
      {isTheirs && <Notice>{t('inbox.unknown.otherwise.theirs', { person: visible(system.asPerson ?? '') })}</Notice>}
    </Section>
  )
}

/** Nobody asks whether it happened: it did, and something else stands there. */
const isKept = ({ state, otherwise, contradiction, answered }: Unknown): boolean => state === 'done' && otherwise.length > 0 && answered === null && (contradiction === null || contradiction.kind === 'kept_otherwise')

function Standing({ view, times }: { view: Unknown; times: Times }) {
  const { t } = useTexts()
  const { contradiction, answered, state } = view
  return (
    <Said isAside className="space-y-2">
      {contradiction && (
        <Notice kind="bad" title={t(`inbox.unknown.kind.${contradiction.kind}`)}>
          <p>{t(`inbox.unknown.kind.${contradiction.kind}.more`)}</p>
          <p className="text-secondary">{times.moment(contradiction.at)}</p>
          {contradiction.isNoted && <p>{t('inbox.unknown.noted')}</p>}
        </Notice>
      )}
      {isKept(view) ? (
        contradiction === null && (
          <Notice title={t('inbox.unknown.kind.kept_otherwise')}>
            <p>{t('inbox.unknown.otherwise.soft')}</p>
          </Notice>
        )
      ) : state === 'unknown' ? (
        <p className="font-medium">{t('inbox.unknown.what')}</p>
      ) : (
        // what was held for true until something else was seen is no good news
        <Notice kind={contradiction ? 'info' : 'good'} title={t(contradiction ? (state === 'done' ? 'inbox.unknown.wasDone' : 'inbox.unknown.wasFailed') : state === 'done' ? 'inbox.unknown.isDone' : state === 'failed' ? 'inbox.unknown.isFailed' : 'inbox.unknown.isOpen')}>
          {answered && (
            <>
              <p className="break-words">{t('inbox.unknown.by', { who: visible(answered.person), at: times.moment(answered.at) })}</p>
              <Quote text={answered.saw} />
            </>
          )}
        </Notice>
      )}
    </Said>
  )
}

function SayWhat({ place, view, at, refresh }: { place: InboxPlace; view: Unknown; at: number | null; refresh(): Promise<void> }) {
  const { client, voice, texts: { t } } = useConsole()
  const { state, send } = useSend(refresh)
  const [saw, setSaw] = useState<(typeof SAW)[number] | null>(null)
  const [lacks, setLacks] = useState<'saw' | 'where' | null>(null)
  const [said, setSaid] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null)
  const words = useNeeded('words')
  const params = { area: place.area.id, attempt: view.id }
  const isOff = isBlocked(state, at)
  /** What was sent last. `before`: when people had looked before. By this the page finds it again when the answer gets lost. */
  const [sent, setSent] = useState<{ what: 'answer' | 'look' | 'note'; before: readonly string[] }>({ what: 'answer', before: [] })
  const form = useRef<HTMLFormElement>(null)
  const isThere = {
    answer: view.answered?.person === place.me.name,
    look: view.looks.some((one) => one.person === place.me.name && !sent.before.includes(one.at)),
    note: view.contradiction?.isNoted === true,
  }[sent.what]
  const hasArrived = state.kind === 'unsure' && isHeard(at, state.since) && isThere
  useEffect(() => {
    if (!hasArrived) return
    form.current?.reset()
    setSaw(null)
  }, [hasArrived])

  const answer = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    const written = event.currentTarget
    const text = words.read(event)
    const field = written.elements.namedItem('where') as HTMLInputElement
    const where = field.value.trim()
    const missing = saw === null ? 'saw' : where === '' ? 'where' : null
    setLacks(missing)
    if (missing === 'where') field.focus()
    if (missing === 'saw') written.querySelector<HTMLInputElement>('input[type=radio]')?.focus()
    if (saw === null || missing !== null || text === null) return
    if (!isOff) {
      setSent({ what: saw === 'cannot_tell' ? 'look' : 'answer', before: view.looks.map((one) => one.at) })
      setSaid(null)
    }
    await send(
      () => client('unknown_results.answer', { params, body: { saw, where, words: text } }),
      async (result) => {
        if (result.outcome === 'taken') written.reset()
        setSaw(null)
        // the form goes away with the next answer, and the keyboard goes to the heading: what is read out before that is cut off
        await refresh()
        setSaid(result.outcome === 'late' ? { kind: 'bad', text: t('inbox.unknown.late') } : { kind: 'good', text: t(saw === 'cannot_tell' ? 'inbox.unknown.thanksLook' : 'inbox.unknown.thanks') })
      },
    )
  }
  const note = (): Promise<void> => {
    setSent({ what: 'note', before: [] })
    return send(
      () => client('unknown_results.note', { params }),
      async () => {
        await refresh()
        voice.say(t('inbox.unknown.noted.you'))
      },
    )
  }
  return (
    <>
      {view.you.mayAnswer && (
        <Section title={t('inbox.unknown.answer')}>
          <form ref={form} onSubmit={(event) => void answer(event)} noValidate className="space-y-4 rounded-lg border bg-paper px-4 py-4">
            <p className="text-label">{t('inbox.unknown.answer.more')}</p>
            <fieldset aria-invalid={lacks === 'saw'} aria-describedby={lacks === 'saw' ? 'saw-error' : undefined}>
              <legend className="mb-1 text-label font-medium">{t('inbox.unknown.saw')}</legend>
              {SAW.map((one) => (
                <label key={one} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
                  <input type="radio" name="saw" className="mt-1 size-4 shrink-0" checked={saw === one} onChange={() => setSaw(one)} />
                  <span>
                    <span className="block font-medium">{t(`inbox.unknown.saw.${one}`)}</span>
                    <span className="block text-secondary">{t(`inbox.unknown.saw.${one}.more`)}</span>
                  </span>
                </label>
              ))}
              {lacks === 'saw' && (
                <p id="saw-error" className="text-label font-medium text-destructive">
                  {t('inbox.unknown.saw.missing')}
                </p>
              )}
            </fieldset>
            <div>
              <label htmlFor="where" className="mb-1 block text-label font-medium">
                {t('inbox.unknown.where')}
              </label>
              <input id="where" name="where" maxLength={200} aria-invalid={lacks === 'where'} aria-describedby={lacks === 'where' ? 'where-error' : undefined} className={FIELD} />
              {lacks === 'where' && (
                <p id="where-error" className="mt-1 text-label font-medium text-destructive">
                  {t('inbox.unknown.where.missing')}
                </p>
              )}
            </div>
            <Sentences name="words" label={t('inbox.unknown.sentence')} error={words.error ? t('inbox.unknown.sentence.missing') : null} />
            <Button type="submit" look="main" disabled={isOff}>
              {saw === null ? t('inbox.unknown.send') : t('inbox.unknown.sendAs', { answer: t(`inbox.unknown.saw.${saw}`) })}
            </Button>
          </form>
        </Section>
      )}
      {view.you.mayNote && (
        <div className="space-y-2">
          <p className="text-label">{t('inbox.unknown.note.more')}</p>
          <Button disabled={isOff} onClick={() => void note()}>
            {t('inbox.unknown.note')}
          </Button>
        </div>
      )}
      <Said when={said} className="empty:hidden">
        {said?.kind === 'good' && <Notice kind="good">{said.text}</Notice>}
      </Said>
      <div role="alert" className="empty:hidden">
        {said?.kind === 'bad' && <Notice kind="bad">{said.text}</Notice>}
      </div>
      <SendingNotice
        state={state}
        at={at}
        sent={sent.what === 'note' ? 'other' : 'answer'}
        became={isThere ? 'arrived' : sent.what === 'note' || view.state === 'unknown' ? 'nothing' : { late: t('inbox.unknown.late') }}
        arrived={{ answer: t('inbox.unknown.thanks'), look: t('inbox.unknown.thanksLook'), note: null }[sent.what]}
      />
    </>
  )
}
