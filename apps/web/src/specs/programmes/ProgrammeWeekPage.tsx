/**
 * The page about one week of a programme, `…/programme/weeks/:weekId` (SGN-4.2): how its projects stood that day and what
 * changed since the page before. While it waits, the programme's Owners and Admins change its text, have it written anew
 * from today's numbers, delete it or send it; what was sent stays as it is.
 *
 * A text is only stored while each of its sentences has a number or a link: the page names those that have none. Numbers
 * that are none of this week's or the last one's are pointed out before it is sent.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { PROGRAMME_RELEASE_LIMITS, type ProgrammeWeek } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { unlessGone } from '../specs-errors'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { sendUnlessSo } from '../hooks/already-so'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsaved } from '../hooks/useUnsaved'
import { pasteMarkdown } from '../markdown-paste'
import { programmeWeeksPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { useVersionTimes } from '../versions/parts'
import { programmeProblem, unprovenIn } from './model'
import { ProgrammeFrame, type ProgrammePlace } from './ProgrammeFrame'
import { WeekState, WRITER_KEYS } from './ProgrammeWeeksPage'
import { DeleteWeekDialog, SendWeekDialog, UnknownNumbers, WriteAgainDialog } from './WeekDialogs'
import { WeekText } from './WeekText'

const MAX = PROGRAMME_RELEASE_LIMITS.weekChars

/** Why a text was not stored: with the sentences that need a number or a link, when that is why. */
interface Refusal extends SpecsProblem {
  sentences: string[]
}
const refusalOf = (error: unknown): Refusal => ({ ...programmeProblem(error), sentences: unprovenIn(error) })

export function WeekEditor({ markdown, now, busy, refusal, onSave, onCancel }: {
  markdown: string
  /** The page as somebody else left it while this person wrote: read above their text, and replaced by the next save. */
  now?: ReactNode
  busy: boolean
  refusal: Refusal | null
  onSave(markdown: string): void
  onCancel(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(markdown)
  const [tried, setTried] = useState(false)
  useUnsaved(!busy && text !== markdown)
  const fault = text.trim() === '' ? t('specs.programmes.weeks.textMissing') : text.length > MAX ? t('specs.programmes.weeks.textTooLong', { max: MAX }) : null
  const said = tried && fault
  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={event => {
        event.preventDefault()
        setTried(true)
        if (fault) document.getElementById(id)?.focus()
        else onSave(text)
      }}
      data-week-editor=""
    >
      {now && (
        <div role="status" className="flex max-w-3xl flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-week-now="">
          <p className="font-medium">{t('specs.programmes.weeks.changedMeanwhile')}</p>
          {now}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-label-sm font-medium">{t('specs.programmes.weeks.text')}</label>
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.programmes.weeks.textHint')}</p>
        <textarea
          id={id}
          rows={18}
          autoFocus
          value={text}
          disabled={busy}
          aria-invalid={said || refusal?.sentences.length ? true : undefined}
          aria-describedby={`${id}-hint${said ? ` ${id}-fault` : ''}`}
          onChange={event => setText(event.target.value)}
          className="w-full max-w-3xl rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 aria-invalid:border-destructive"
          onPaste={pasteMarkdown}
          data-week-text-input=""
        />
        {said && <p id={`${id}-fault`} className="text-label-sm text-destructive">{fault}</p>}
      </div>
      {/* what was refused before is of a text that is not there any more */}
      {!said && <SpecsProblemNotice problem={refusal} />}
      {!said && refusal && refusal.sentences.length > 0 && (
        <ul className="flex max-w-3xl list-disc flex-col gap-1 pl-5 text-label-sm wrap-anywhere" data-week-unproven={refusal.sentences.length}>
          {refusal.sentences.map((sentence, i) => <li key={i}>{sentence}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-week-save="">{busy ? t('specs.releases.form.saving') : t('specs.releases.form.save')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

export function WeekView({ week: w, path }: { week: ProgrammeWeek; path: string }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  return (
    <>
      <p className="text-label-sm text-foreground/70" data-week-written-by={w.writtenBy}>
        {t(WRITER_KEYS[w.writtenBy])} {w.since ? t('specs.programmes.weeks.since', { date: day(w.since) }) : t('specs.programmes.weeks.first')}
      </p>
      {!w.sentAt && <UnknownNumbers numbers={w.unknownNumbers} />}
      <div className={`${SPECS_PANEL} min-w-0 p-4 sm:p-6`}><WeekText markdown={w.markdown} base={path} /></div>
    </>
  )
}

type Dialog = 'send' | 'again' | 'delete'

function Week({ org, project, weekId, client }: ProgrammePlace & { weekId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const params = { orgId: org.orgId, programmeId: project.id, weekId }
  const read = useCallback(() => client.call('specs.programmeWeeks.get', { params: { orgId: org.orgId, programmeId: project.id, weekId } }), [client, org.orgId, project.id, weekId])
  const { state, reload } = useQuietRead<ProgrammeWeek>(read, org.orgId, project.id)
  /** The page as it was when the person began to change it: a save says which version that was. */
  const [editing, setEditing] = useState<ProgrammeWeek | null>(null)
  /** Somebody else changed it meanwhile: `editing` is their page then. */
  const [overtaken, setOvertaken] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState('')
  const saving = useOneAction(refusalOf)
  const title = useRef<HTMLHeadingElement>(null)
  // a button that went with what it did leaves the reader at the heading
  useEffect(() => {
    if (said && !dialog && !editing && isFocusLost()) title.current?.focus()
  }, [said, dialog, editing, state])
  const all = programmeWeeksPath(org.slug, project.key)
  const back = (
    <ShellLink href={all} className="inline-flex w-fit items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent" data-programme-weeks-back="">
      <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
      {t('specs.programmes.weeks.all')}
    </ShellLink>
  )

  if (state.status === 'loading') return <SkeletonRows rows={5} label={t('specs.programmes.weeks.loading')} />
  if (state.status === 'error') {
    const failed = programmeProblem(state.error)
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <SpecsProblemNotice problem={failed.gone ? { key: 'specs.programmes.weeks.gone' } : failed} {...(failed.gone ? {} : { onRetry: () => void reload(false) })} />
        {back}
      </div>
    )
  }
  const week = state.value
  const date = day(week.day)
  const waiting = week.mayManage && !week.sentAt
  const done = async (words: string) => {
    await reload(true)
    setDialog(null)
    setEditing(null)
    setOvertaken(false)
    setSaid(words)
  }
  const close = () => {
    setDialog(null)
    void reload(true)
  }
  return (
    <section aria-labelledby="programme-week-heading" className="flex min-w-0 flex-col gap-4" data-programme-week-page={week.id}>
      {back}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <h2 ref={title} tabIndex={-1} id="programme-week-heading" className="text-xl font-semibold tracking-tight outline-none">{t('specs.programmes.weeks.of', { date })}</h2>
          <WeekState week={week} />
        </div>
        {waiting && !editing && (
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton onClick={() => { setSaid(''); saving.setProblem(null); setEditing(week) }} data-week-edit="">{t('specs.releases.list.change')}</SecondaryButton>
            <SecondaryButton onClick={() => setDialog('again')} data-week-again="">{t('specs.programmes.weeks.again')}</SecondaryButton>
            <DangerButton onClick={() => setDialog('delete')} data-week-delete="">{t('specs.releases.delete.button')}</DangerButton>
            <PrimaryButton onClick={() => setDialog('send')} data-week-send="">{t('specs.programmes.weeks.send')}</PrimaryButton>
          </div>
        )}
      </div>
      <p role="status" className={said ? 'text-label-sm' : 'sr-only'} data-week-said="">{said}</p>
      {editing ? (
        <WeekEditor
          markdown={editing.markdown}
          {...(overtaken ? { now: <WeekText markdown={editing.markdown} base={programmeWeeksPath(org.slug, project.key, week.id)} /> } : {})}
          busy={saving.busy}
          refusal={saving.problem}
          onCancel={() => {
            setEditing(null)
            setOvertaken(false)
          }}
          onSave={markdown =>
            void saving.run(async () => {
              try {
                if (markdown !== editing.markdown) await sendUnlessSo({ markdown }, () => client.call('specs.programmeWeeks.edit', { params, body: { version: editing.version, markdown } }), read)
              } catch (error) {
                if (codeOf(error) !== 'version_conflict') throw error
                // their page above this person's text, which the next save stores in its place
                setEditing(await read())
                setOvertaken(true)
                return
              }
              await done(t('specs.programmes.weeks.saidSaved'))
            })
          }
        />
      ) : (
        <WeekView week={week} path={programmeWeeksPath(org.slug, project.key, week.id)} />
      )}
      {dialog === 'send' && (
        <SendWeekDialog
          week={week}
          date={date}
          onClose={close}
          onConfirm={async read => {
            await client.call('specs.programmeWeeks.send', { params, body: { version: read.version } })
            await done(t('specs.programmes.weeks.saidSent'))
          }}
        />
      )}
      {dialog === 'again' && (
        <WriteAgainDialog
          onClose={close}
          onConfirm={async () => {
            const leadOn = wayFromHere()
            const next = await client.call('specs.programmeWeeks.write', { params: { orgId: org.orgId, programmeId: project.id } })
            if (next.id !== week.id) leadOn(programmeWeeksPath(org.slug, project.key, next.id))
            else await done(t('specs.programmes.weeks.saidAgain'))
          }}
        />
      )}
      {dialog === 'delete' && (
        <DeleteWeekDialog
          date={date}
          onClose={close}
          onConfirm={async () => {
            const leadOn = wayFromHere()
            await unlessGone(client.call('specs.programmeWeeks.delete', { params }))
            leadOn(all, { isGone: true })
          }}
        />
      )}
    </section>
  )
}

export default function ProgrammeWeekPage({ projectKey, weekId, client = platform }: { projectKey: string; weekId: string; client?: SpecsClient }) {
  return <ProgrammeFrame projectKey={projectKey} client={client} current="weeks" render={place => <Week {...place} weekId={weekId} client={client} />} />
}
