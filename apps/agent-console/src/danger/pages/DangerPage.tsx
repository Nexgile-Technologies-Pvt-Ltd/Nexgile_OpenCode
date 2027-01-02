/** One of these letters: what it says, who has written it, where it stands, and what somebody of the company does about it. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, usePlace, useTexts } from '../../state/console.tsx'
import { type Act, type ActWords, useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { type DangerState, isOnlyData, mayDecide, pathToDangers, personIn, type Report, saysIn } from '../danger.ts'
import { Sentences } from './Sentences.tsx'

/** A colleague who looks after it meanwhile is seen soon. */
const EVERY_MS = 5_000
const LONGEST_NOTE = 500
const WORDS: ActWords = { unsure: 'danger.unsure', refused: (error) => (error.reason === 'changed' ? <Changed /> : <ErrorWords error={error} />) }

function Changed() {
  const { t } = useTexts()
  return <Notice kind="bad" title={t('danger.changed')} />
}

export function DangerPage({ area, me, id }: { area: AreaOfMe; me: { id: string }; id: string }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  usePlace()
  const known = useAnswer('danger_reports.get', { params: { area: area.id, report: id } }, { every: EVERY_MS })
  const act = useActWith(known, WORDS)
  const { data: report } = known
  /** `note` undefined: what stands there stays. */
  const decide = (to: DangerState, said: string, note?: string): void => {
    if (!report) return
    void act.run(() => client('danger_reports.decide', { params: { area: area.id, report: id }, body: { was: report.state, state: to, ...(note !== undefined && { note }) } }), {
      isDone: (now) => now.state === to && (now.decidedBy === null || now.decidedBy.id === me.id) && (note === undefined || now.note === note), said,
    })
  }
  return (
    <Page
      title={report ? saysIn(t, report.says) : t('danger.one')} of={t('danger.title')} known={known}
      above={<Link to={pathToDangers(area.id)} className="mb-3 inline-block text-label underline underline-offset-2">{t('danger.toList')}</Link>}
    >
      {report && (
        <div className="max-w-4xl space-y-6" data-danger={id} data-state={report.state}>
          <Stands report={report} isOwn={report.decidedBy?.id === me.id} />
          <section aria-labelledby="danger-says">
            <h2 id="danger-says" className="mb-2 text-label-lg font-semibold">{t('danger.says')}</h2>
            <Sentences area={area.id} report={report} />
          </section>
          <dl className="grid gap-x-6 gap-y-2 text-label sm:grid-cols-[max-content_1fr]">
            {(report.name !== null || report.contact !== null) && (
              <Fact name={t('danger.who')}><bdi>{visible(report.name ?? report.contact!)}</bdi>{report.name !== null && report.contact !== null && report.contact !== report.name && <> (<bdi className="break-all">{visible(report.contact)}</bdi>)</>}</Fact>
            )}
            <Fact name={t('danger.came')}>{t(`danger.by.${report.by}`, { day: dayIn(language, report.came) })}</Fact>
            <Fact name={t('danger.package')}><span className="wrap-anywhere">{visible(report.run.packageTitle ?? report.run.package)}</span></Fact>
            <Fact name={t('danger.run')}><Link to={areaPath(area.id, 'runs', report.run.id)} className="underline underline-offset-2">{t('danger.run.open')}</Link></Fact>
          </dl>
          {mayDecide(area) ? <Decide key={`${report.state} ${report.decidedBy?.id}`} report={report} isOwn={report.decidedBy?.id === me.id} act={act} decide={decide} /> : <Note report={report} />}
          {act.trouble}
        </div>
      )}
    </Page>
  )
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-secondary">{name}</dt>
    <dd className="min-w-0 break-words max-sm:mb-1">{children}</dd>
  </>
)

/** Where it stands, and what that means for the agents. */
function Stands({ report: { says, state, tellBy, decidedBy, decidedAt }, isOwn }: { report: Report; isOwn: boolean }) {
  const { t, language } = useTexts()
  const since = decidedAt === null ? '' : momentIn(language, Date.parse(decidedAt))
  const title = state === 'open' ? t('danger.stands.open') : state === 'looked_after' && isOwn ? t('danger.stands.looked_after.own', { at: since }) : t(state === 'none' && isOnlyData(says) ? 'danger.stands.none.data' : `danger.stands.${state}`, { who: personIn(t, decidedBy), at: since })
  const isGoingOn = state === 'open' || state === 'looked_after'
  return (
    <>
      <Notice kind={state === 'open' ? 'bad' : state === 'done' ? 'good' : 'info'} title={title}>
        <p>{t(`danger.stands.${state}.more`)}</p>
        {isGoingOn && !isOnlyData(says) && <p className="mt-1">{t('danger.duty')}</p>}
      </Notice>
      {isGoingOn && tellBy !== null && <Tell by={Date.parse(tellBy)} />}
    </>
  )
}

/** Data of somebody is in the wrong hands: until when an authority may have to hear of it. */
function Tell({ by }: { by: number }) {
  const { t, language } = useTexts()
  const isOver = useNow() >= by
  return (
    <Notice kind="bad" title={t(isOver ? 'danger.tell.over' : 'danger.tell', { at: momentIn(language, by) })} data-tell-by={new Date(by).toISOString()}>
      <p>{t(isOver ? 'danger.tell.over.more' : 'danger.tell.more')}</p>
      <p className="mt-1">{t('danger.tell.whom')}</p>
    </Notice>
  )
}

/** What was done about it, for whoever can only read it. */
function Note({ report: { note, isNoteHidden } }: { report: Report }) {
  const { t } = useTexts()
  if (note === null && !isNoteHidden) return null
  return (
    <section aria-labelledby="danger-note">
      <h2 id="danger-note" className="mb-2 text-label-lg font-semibold">{t('danger.note')}</h2>
      <p className="break-words whitespace-pre-wrap">{note === null ? t('danger.note.hidden') : visible(note)}</p>
    </section>
  )
}

function Decide({ report, isOwn, act, decide }: { report: Report; isOwn: boolean; act: Act<Report>; decide(to: DangerState, said: string, note?: string): void }) {
  const { t } = useTexts()
  const { says, state, note, isNoteHidden } = report
  /** Null: this person has written nothing into it yet, and it shows what stands there. */
  const [written, setWritten] = useState<string | null>(null)
  const [isMissing, setMissing] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const was = useRef(report.decidedAt)
  useEffect(() => {
    // it was saved: from now on it shows what stands there
    if (was.current !== report.decidedAt) setWritten(null)
    was.current = report.decidedAt
  }, [report.decidedAt])
  const text = (written ?? note ?? '').trim()
  const button = { 'aria-disabled': act.isBusy } as const
  const isData = isOnlyData(says)
  const none = <Button {...button} onClick={() => decide('none', t(isData ? 'danger.said.none.data' : 'danger.said.none'))}>{t(isData ? 'danger.none.data' : 'danger.none')}</Button>
  if (state === 'open') {
    return (
      <>
        <Note report={report} />
        <div className="flex flex-wrap gap-2">
          <Button look="main" {...button} onClick={() => decide('looked_after', t('danger.said.looked_after'))}>{t('danger.look')}</Button>
          {none}
        </div>
      </>
    )
  }
  if (state !== 'looked_after') {
    return (
      <>
        <Note report={report} />
        <Button {...button} onClick={() => decide('open', t('danger.said.open'))}>{t('danger.again')}</Button>
      </>
    )
  }
  const save = (to: 'looked_after' | 'done', said: string): void => {
    // what somebody else has written and only they can read is enough to be done
    if (text === '' && !(isNoteHidden && to === 'done')) {
      setMissing(true)
      field.current?.focus()
      return
    }
    decide(to, said, text === '' ? undefined : text)
  }
  return (
    <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
      <h2 className="text-label-lg font-semibold"><label htmlFor="danger-note-text">{t('danger.note')}</label></h2>
      {isNoteHidden && <p className="text-label">{t('danger.note.hidden')} {t('danger.note.over')}</p>}
      <textarea
        ref={field} id="danger-note-text" rows={3} maxLength={LONGEST_NOTE} value={written ?? note ?? ''} aria-invalid={isMissing} aria-describedby={isMissing ? 'danger-note-missing' : 'danger-note-hint'}
        onChange={(event) => { setWritten(event.target.value); setMissing(false) }} className={FIELD}
      />
      {isMissing ? <p id="danger-note-missing" role="alert" className="text-label font-medium text-destructive">{t('danger.note.missing')}</p> : <p id="danger-note-hint" className="text-label text-secondary">{t('danger.note.hint')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button look="main" {...button} onClick={() => save('done', t('danger.said.done'))}>{t('danger.done')}</Button>
        <Button {...button} onClick={() => save('looked_after', t('danger.said.saved'))}>{t('danger.save')}</Button>
        {!isOwn && <Button {...button} onClick={() => decide('looked_after', t('danger.said.looked_after'))}>{t('danger.take')}</Button>}
        {none}
        <Button {...button} onClick={() => decide('open', t('danger.said.open'))}>{t('danger.back')}</Button>
      </div>
    </div>
  )
}
