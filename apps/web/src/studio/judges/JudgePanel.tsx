/**
 * One judge beside the list (QUA-1): what it asks, as a form for whoever may change it, what this project has of it, its versions, and
 * whether it judges as people do. What somebody typed stays in the tab until it is saved.
 */
import { useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, type StudioJudge, type StudioJudgeInfo, type StudioJudgeProposal, type StudioJudgeUse, type StudioJudgeVersion, type StudioProjectJudge } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { wayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { SUMMARY } from '../layout'
import { focusLater, type Press } from '../meanwhile'
import { MoreNotSeen, notSeen } from '../not-seen'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useHolds } from '../seen'
import { untilGone } from '../studio-errors'
import { useKeptFresh } from '../tests/use-kept'
import { isGroup, keepUnsent, unsentOf } from '../unsent'
import { Approve } from './Approve'
import { AsPeople } from './AsPeople'
import { cleaned, draftOf, isSame, NEW_DRAFTS, problemsOf, type Draft } from './fields'
import { JudgeFacts, ReadyFacts, readFile } from './JudgeFacts'
import { JudgeForm } from './JudgeForm'
import { whyWords } from './fit-words'
import { OrgSeverity } from './OrgSeverity'
import { Card, Refused, Segments } from './parts'
import { agreementWords, judgesProblem, testsWords, wrongFields } from './words'

export interface PanelProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  mayEdit: boolean
  roles: readonly string[]
  heading: RefObject<HTMLHeadingElement>
}

/** What a form keeps in the tab: the fields, and the version of the judge that they began with. */
interface Kept {
  draft: Draft
  base: number
}
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && isGroup(kept.draft) && typeof (kept.draft as { title?: unknown }).title === 'string' && typeof kept.base === 'number'
const NOTHING_REFUSED: ReadonlyMap<string, string> = new Map()

/** What was typed, kept in the tab. Null: nothing. */
function useDraft(place: string): [Kept | null, (kept: Kept | null) => void] {
  const [kept, setKept] = useState<Kept | null>(() => unsentOf(place, isKept))
  const keep = useCallback((next: Kept | null) => {
    setKept(next)
    keepUnsent(place, next)
  }, [place])
  return [kept, keep]
}

// ── a new one ────────────────────────────────────────────────────────────────

interface NewJudgeProps extends PanelProps {
  start: 'model' | 'program'
  /** The page of a program of one's own (EVA-5). Null: it cannot be written here. */
  onCode: (() => void) | null
  /** A judge to begin with. */
  from: Draft | null
  /** Saved. `isWanted`: the project shall have it too. */
  onMade(judge: StudioJudge, isWanted: boolean, go: Press['go']): Promise<void>
}

export function NewJudge({ client, params, roles, heading, start, from, onCode, onMade }: NewJudgeProps) {
  const { t } = useTranslation()
  const { orgId } = params
  const [kept, keep] = useDraft(`judge.${orgId}.new.${start}`)
  const [isWanted, setIsWanted] = useState(true)
  const [isSent, setIsSent] = useState(false)
  const [refused, setRefused] = useState(NOTHING_REFUSED)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, judgesProblem)
  const draft = kept?.draft ?? from ?? NEW_DRAFTS[start]
  const kind = draft.check ? 'program' : 'model'
  const put = (next: Draft) => keep({ draft: next, base: 0 })
  const send = () => {
    setIsSent(true)
    setRefused(NOTHING_REFUSED)
    if (problemsOf(draft).size > 0) return
    void run('make', async ({ go }) => {
      const body = { file: cleaned(draft) as unknown as Record<string, unknown> }
      const made = await once(body, (idempotencyKey) => client.call('studio.judges.create', { params: { orgId }, body }, { idempotencyKey })).catch((caught: unknown) => {
        setRefused(wrongFields(caught))
        throw caught
      })
      keep(null)
      await onMade(made, isWanted, go)
    })
  }
  return (
    <Card name="new" title={t('studio.judges.new.title')} heading={heading}>
      <form noValidate className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (busy === null) send() }}>
        <Segments<'model' | 'program' | 'code'>
          name="kind" label={t('studio.judges.new.who')} value={kind} disabled={busy !== null}
          onChange={(next) => {
            if (next === 'code') return onCode?.()
            setIsSent(false)
            put({ ...NEW_DRAFTS[next], title: draft.title, ...(draft.description && { description: draft.description }) })
          }}
          options={[['model', t('studio.judges.new.model')], ['program', t(onCode ? 'studio.judges.new.check' : 'studio.judges.new.program')], ...(onCode ? [['code', t('studio.judges.new.code')] as const] : [])]}
        />
        <JudgeForm draft={draft} onChange={put} isSent={isSent} refused={refused} disabled={busy !== null} roles={roles} />
        <label className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm">
          <input type="checkbox" checked={isWanted} disabled={busy !== null} onChange={(event) => setIsWanted(event.target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-judge-wanted="" />
          <span className="min-w-0 wrap-anywhere">{t('studio.judges.new.turnOn')}</span>
        </label>
        <Refused error={error} />
        <div className="flex flex-wrap gap-2">
          <PrimaryButton type="submit" disabled={busy !== null} data-make-judge="">{t(busy ? 'studio.judges.saving' : 'studio.judges.new.make')}</PrimaryButton>
          {kept && <SecondaryButton type="button" disabled={busy !== null} onClick={() => { keep(null); setIsSent(false) }}>{t('studio.judges.takeBack')}</SecondaryButton>}
        </div>
      </form>
    </Card>
  )
}

// ── one of the library ───────────────────────────────────────────────────────

interface JudgePanelProps extends PanelProps {
  id: string
  /** The version of the project. Another one is a reason to ask again which projects have the judge. */
  version: number
  /** What the project has of it. */
  has: readonly StudioProjectJudge[]
  /** Whether it fits the agents of the project (EVA-2). Undefined for one that does not come with the program. */
  fits: StudioJudgeProposal | undefined
  /** This person may write the rules of the organisation. */
  mayRule: boolean
  /** Says what the person did. */
  onSay(words: string): void
  /** Something of this judge is another one now. */
  onChanged(): void
  onDeleted(title: string, go: Press['go']): void
  /** Takes the newest version into the project. */
  onTake(name: string, version: number): void
  isTaking: boolean
  onCopy(draft: Draft): void
  /** The page of a judge that is a program, in this project. */
  hrefOfProgram(name: string): string
}

export function JudgePanel({ client, params, version, orgSlug, mayEdit, roles, heading, id, has, fits, mayRule, onSay, onChanged, onDeleted, onTake, isTaking, onCopy, hrefOfProgram }: JudgePanelProps) {
  const { t } = useTranslation()
  const { orgId } = params
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version of the project may have it, or have it no more
  const ask = useCallback((signal: AbortSignal) => client.call('studio.judges.get', { params: { orgId, judgeId: id } }, { signal }), [client, orgId, id, version])
  const { value, error, again } = useKeptFresh(ask)
  const [dialog, setDialog] = useState<{ version: StudioJudgeVersion } | 'delete' | null>(null)
  const read = useMemo(() => value && readFile(value.file), [value])
  const changed = useCallback(() => {
    again()
    onChanged()
  }, [again, onChanged])
  const judge = value?.judge
  const isMine = mayEdit && judge?.isReady === false
  /** Its text is written in a project (EVA-5), so there is no form for it here. */
  const isProgram = judge?.language != null
  const waits = value?.waits ?? null
  /** Projects that keep it when it is deleted. */
  const having = value ? value.uses.length + value.unseen : 0
  const title = judge ? written(judge.title) : t('studio.judges.one')
  // The heading stays while the judge is read: it has the focus
  return (
    <>
      <Card name="judge" title={title} heading={heading}>
        {!value && (error !== null ? <><Refused error={error} /><SecondaryButton className="w-fit" onClick={again}>{t('common.retry')}</SecondaryButton></> : <LoadingRows label={t('studio.judges.reading')} />)}
        {value && judge && (
          <>
            {judge.about && (!isMine || isProgram) && <p dir="auto" className="text-secondary wrap-anywhere">{written(judge.about)}</p>}
            {judge.isReady && fits && <Fits fits={fits} isTaken={has.length > 0} />}
            {judge.isReady && <ReadyFacts judge={judge} />}
            {judge.isReady && <OrgSeverity client={client} orgId={orgId} judge={judge} severity={value.severity} mayRule={mayRule} onSaved={(isBack) => { onSay(t(isBack ? 'studio.judges.did.severityBack' : 'studio.judges.did.severityOrg', { title })); changed() }} onStale={changed} />}
            {judge.isReady && read && (
              <details className="min-w-0" data-judge-asks="">
                <summary className={SUMMARY}>{t(read.kind === 'program' ? 'studio.judges.page.checks' : 'studio.judges.page.asks')}</summary>
                <div className="mt-2 flex min-w-0 flex-col gap-3">
                  <p className="text-label-sm text-secondary">{t('studio.judges.ready.about')}</p>
                  <JudgeFacts judge={read} saysHowBad={false} />
                </div>
              </details>
            )}
            {judge.isReady && !read && <p>{t('studio.judges.unreadable')}</p>}
            {value && waits && (
              <Approve
                key={waits.version} client={client} orgId={orgId} shown={{ ...value, waits }} onStale={changed}
                onDecided={(decision, version) => { onSay(t(decision === 'approve' ? 'studio.judges.did.approved' : 'studio.judges.did.refused', { title, version })); changed() }}
              />
            )}
            {isProgram && judge.version !== waits?.version && (
              <>
                {(judge.state !== 'open' || waits) && <p className="text-label-sm" data-judge-state={judge.state}>{t(judge.state === 'open' ? 'studio.judges.program.shown.open' : judge.state === 'refused' ? 'studio.judges.program.shown.refused' : 'studio.judges.program.shown.waits', { version: judge.version })}</p>}
                {read ? <JudgeFacts judge={read} code={value.code?.text} /> : <p>{t('studio.judges.unreadable')}</p>}
              </>
            )}
            {!judge.isReady && !isProgram && (isMine
              ? <Edit client={client} orgId={orgId} shown={value} roles={roles} onSaved={(version) => { onSay(t('studio.judges.did.saved', { title, version })); changed() }} onStale={changed} />
              : read ? <JudgeFacts judge={read} /> : <p>{t('studio.judges.unreadable')}</p>)}
            <InProject has={has} newest={judge} orgSlug={orgSlug} projectId={params.projectId} mayEdit={mayEdit} isTaking={isTaking} onTake={onTake} hrefOfProgram={isProgram ? hrefOfProgram : undefined} />
            {isProgram && has.length === 0 && <p className="text-label-sm text-secondary">{t('studio.judges.program.shown.how')}</p>}
            {judge.isReady && mayEdit && read?.kind === 'model' && (
              <SecondaryButton
                className="w-fit" data-copy-judge=""
                onClick={() => onCopy({ title: t('studio.judges.ready.copyTitle', { title: judge.title }), question: read.question, scale: structuredClone(read.scale), good_from: read.goodFrom, sees: [...read.sees], examples: read.examples.map((one) => ({ ...one })) })}
              >
                {t('studio.judges.ready.copy')}
              </SecondaryButton>
            )}
            <Versions judge={judge} versions={value.versions} onLook={(version) => setDialog({ version })} />
            <Uses id={id} judge={judge} uses={value.uses} orgSlug={orgSlug} />
            <MoreNotSeen unseen={value.unseen} seen={value.uses.length} />
            {isMine && <button type="button" onClick={() => setDialog('delete')} className="w-fit rounded-md px-2 py-1.5 text-label-sm font-medium text-destructive outline-none hover:bg-destructive/5 focus-visible:ring-2 focus-visible:ring-accent" data-delete-judge="">{t('studio.judges.delete.button')}</button>}
          </>
        )}
      </Card>
      {value && judge && judge.counts.kind !== 'program' && !isProgram && <AsPeople client={client} params={params} orgSlug={orgSlug} judge={judge} scale={read?.kind === 'model' ? read.scale : null} mayEdit={mayEdit} onSay={onSay} onChanged={changed} />}
      {dialog === 'delete' && value && (
        <ConfirmDialog
          danger name="delete-judge" title={t('studio.judges.delete.title', { title })} description={<p>{t('studio.judges.delete.about', { count: having, number: formatNumber(having) })} {notSeen(t, value.unseen, having)}</p>} confirmLabel={t('studio.judges.delete.button')} busyLabel={t('studio.judges.delete.busy')} onClose={() => setDialog(null)}
          onConfirm={async () => {
            const go = wayFromHere()
            await untilGone(client.call('studio.judges.delete', { params: { orgId, judgeId: id } }))
            setDialog(null)
            keepUnsent(`judge.${orgId}.${id}`, null)
            onDeleted(title, go)
          }}
        />
      )}
      {dialog !== null && dialog !== 'delete' && judge && (
        <OldVersion
          client={client} orgId={orgId} judge={judge} version={dialog.version} mayEdit={isMine && !isProgram} onClose={() => setDialog(null)}
          onBack={(now) => { setDialog(null); onSay(t('studio.judges.did.broughtBack', { version: dialog.version.version, now })); changed() }}
        />
      )}
    </>
  )
}

/** Whether it has something to look at here: whoever looks for a judge that nobody offered reads why. */
function Fits({ fits, isTaken }: { fits: StudioJudgeProposal; isTaken: boolean }) {
  const { t } = useTranslation()
  const words = whyWords(t, fits)
  if (words === null) return null
  const key = fits.state === 'offered' ? 'studio.judges.fit.itFits' : fits.state === 'possible' ? 'studio.judges.fit.itMay' : 'studio.judges.fit.itSeesNothing'
  return <p dir="auto" className="rounded-lg bg-sunken px-3 py-2 text-label-sm wrap-anywhere" data-judge-fits={fits.state}><span className="font-medium">{t(key)}</span> {words}{isTaken && fits.state === 'nothing' && ` ${t('studio.judges.fit.takenForNothing')}`}</p>
}

/** Who has read its program, and what they said. */
const stateWords = (t: TFunction, { state, decidedBy, decidedAt, reason }: StudioJudgeVersion): string => {
  if (state === 'waits' || decidedAt === null) return t('studio.judges.program.state.waits')
  return `${t(state === 'open' ? 'studio.judges.program.state.open' : 'studio.judges.program.state.refused', { name: nameOr(t, decidedBy), time: formatDateTime(decidedAt) })} ${written(reason)}`.trim()
}

function Versions({ judge, versions, onLook }: { judge: StudioJudgeInfo; versions: readonly StudioJudgeVersion[]; onLook(version: StudioJudgeVersion): void }) {
  const { t } = useTranslation()
  if (versions.length === 0) return null
  return (
    <details className="min-w-0" data-judge-versions={versions.length}>
      <summary className={SUMMARY}>{t('studio.judges.versions.title', { count: versions.length, number: formatNumber(versions.length) })}</summary>
      <ul role="list" className="mt-2 flex min-w-0 flex-col divide-y divide-border">
        {versions.map((one) => (
          <li key={one.version} className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2" data-judge-version={one.version}>
            <div className="min-w-0 flex-1 basis-48 text-label-sm">
              <p dir="auto" className="wrap-anywhere"><span className="font-medium">{t('studio.judges.versions.number', { version: one.version })}</span> {written(one.note)}</p>
              <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.judges.versions.by', { name: nameOr(t, one.writtenBy), time: formatDateTime(one.writtenAt) })}{judge.counts.kind !== 'program' && one.agreement && ` ${t('studio.judges.versions.agrees', { share: agreementWords(t, judge.counts, one.agreement) })}`}</p>
              {judge.language !== null && <p dir="auto" className="text-secondary wrap-anywhere" data-version-state={one.state}>{stateWords(t, one)}</p>}
            </div>
            {one.version !== judge.version && <SecondaryButton onClick={() => onLook(one)} aria-label={t('studio.judges.versions.lookOf', { version: one.version })}>{t('studio.judges.versions.look')}</SecondaryButton>}
          </li>
        ))}
      </ul>
    </details>
  )
}

const MOST_USES = 100
function Uses({ id, judge, uses, orgSlug }: { id: string; judge: StudioJudgeInfo; uses: readonly StudioJudgeUse[]; orgSlug: string }) {
  const { t } = useTranslation()
  if (uses.length === 0) return null
  return (
    <details className="min-w-0" data-judge-uses={uses.length}>
      <summary className={SUMMARY}>{t('studio.judges.uses.title', { count: uses.length, number: formatNumber(uses.length) })}</summary>
      <ul role="list" className="mt-2 flex min-w-0 flex-col gap-1 text-label-sm">
        {uses.slice(0, MOST_USES).map(({ project, version }) => (
          <li key={project.id} className="min-w-0 wrap-anywhere"><ShellLink href={studioProjectPath(orgSlug, project.id, 'tests', { page: 'judges', judge: id })} dir="auto" className={LINK}>{written(project.title)}</ShellLink> <span className="text-secondary">{t(version < judge.version ? 'studio.judges.uses.old' : 'studio.judges.uses.newest', { version })}</span></li>
        ))}
        {uses.length > MOST_USES && <li className="text-secondary">{t('studio.judges.uses.more', { number: formatNumber(uses.length - MOST_USES) })}</li>}
      </ul>
    </details>
  )
}

/** The form of a judge that is there. Its next version is saved on top of the one that the person saw. */
function Edit({ client, orgId, shown: { judge, file }, roles, onSaved, onStale }: { client: StudioClient; orgId: string; shown: StudioJudge; roles: readonly string[]; onSaved(version: number): void; onStale(): void }) {
  const { t } = useTranslation()
  const place = `judge.${orgId}.${judge.id}`
  const [kept, keep] = useDraft(place)
  const [note, setNote] = useState('')
  const [isSent, setIsSent] = useState(false)
  const [refused, setRefused] = useState(NOTHING_REFUSED)
  const once = useOnce()
  const untilHolds = useHolds(file)
  const { busy, error, run } = useStep(undefined, judgesProblem)
  const saved = draftOf(file)
  const draft = kept?.draft ?? saved
  const isNew = kept !== null && !isSame(kept.draft, saved)
  // somebody saved another version since these words were begun
  const isStale = isNew && kept.base < judge.version
  const button = useRef<HTMLButtonElement>(null)
  const put = (next: Draft) => keep(isSame(next, saved) ? null : { draft: next, base: kept?.base ?? judge.version })
  const send = () => {
    setIsSent(true)
    setRefused(NOTHING_REFUSED)
    if (problemsOf(draft).size > 0 || !isNew) return
    void run('save', async () => {
      const body = { base: kept.base, file: cleaned(draft) as unknown as Record<string, unknown>, note: note.replaceAll(/\s+/g, ' ').trim() }
      try {
        const now = await once(body, (idempotencyKey) => client.call('studio.judges.write', { params: { orgId, judgeId: judge.id }, body }, { idempotencyKey }))
        await untilHolds(() => onSaved(now.judge.version))
        keep(null)
        setNote('')
        setIsSent(false)
      } catch (caught) {
        setRefused(wrongFields(caught))
        if (reasonOf(caught) === 'newer_version') onStale()
        throw caught
      }
    })
  }
  return (
    <form noValidate className="flex min-w-0 flex-col gap-4" data-judge-edit={judge.id} onSubmit={(event) => { event.preventDefault(); if (busy === null) send() }}>
      <JudgeForm draft={draft} onChange={put} isSent={isSent} refused={refused} disabled={busy !== null} roles={roles} />
      {isNew && <TextField id={`judge-note-${judge.id}`} label={t('studio.judges.form.note')} hint={t('studio.judges.form.noteHint')} value={note} maxLength={STUDIO_PROJECT_LIMITS.message} dir="auto" autoComplete="off" disabled={busy !== null} onChange={(event) => setNote(event.target.value)} />}
      {isStale && (
        <Notice>
          <p data-judge-stale="">{t('studio.judges.stale', { version: judge.version, name: nameOr(t, judge.writtenBy) })}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <SecondaryButton type="button" onClick={() => { keep({ draft, base: judge.version }); focusLater()(button.current) }} data-stale="mine">{t('studio.judges.staleMine')}</SecondaryButton>
            <SecondaryButton type="button" onClick={() => keep(null)} data-stale="theirs">{t('studio.judges.staleTheirs')}</SecondaryButton>
          </div>
        </Notice>
      )}
      {!isStale && <Refused error={error} />}
      {isNew && !isStale && (
        <div className="flex flex-wrap gap-2">
          <PrimaryButton ref={button} type="submit" disabled={busy !== null} data-save-judge="">{busy ? t('studio.judges.saving') : t('studio.judges.save', { version: judge.version + 1 })}</PrimaryButton>
          <SecondaryButton type="button" disabled={busy !== null} onClick={() => { keep(null); setIsSent(false); setRefused(NOTHING_REFUSED) }}>{t('studio.judges.takeBack')}</SecondaryButton>
        </div>
      )}
    </form>
  )
}

function InProject({ has, newest, orgSlug, projectId, mayEdit, isTaking, onTake, hrefOfProgram }: { has: readonly StudioProjectJudge[]; newest: StudioJudgeInfo; orgSlug: string; projectId: string; mayEdit: boolean; isTaking: boolean; onTake(name: string, version: number): void; hrefOfProgram: ((name: string) => string) | undefined }) {
  const { t } = useTranslation()
  if (has.length === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-2 rounded-lg bg-sunken px-3 py-2 text-label-sm" data-judge-in-project={has.length}>
      {has.map((one) => {
        const isOld = one.of !== null && one.of.version < newest.version && newest.state === 'open'
        return (
          <li key={one.name} className="flex min-w-0 flex-col items-start gap-1">
            <p className="wrap-anywhere">
              {t(isOld ? 'studio.judges.inProject.old' : 'studio.judges.inProject.newest', { version: one.of?.version ?? 1, newest: newest.version })}
              {one.of?.changed && ` ${t('studio.judges.inProject.changed')}`} {testsWords(t, one)}
            </p>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              {isOld && mayEdit && <SecondaryButton disabled={isTaking} onClick={() => onTake(one.name, newest.version)} data-take-version={newest.version}>{t('studio.judges.inProject.take', { version: newest.version })}</SecondaryButton>}
              {hrefOfProgram && <ShellLink href={hrefOfProgram(one.name)} aria-label={`${t('studio.judges.program.shown.page')}: ${one.name}`} className={LINK} data-judge-page={one.name}>{t('studio.judges.program.shown.page')}</ShellLink>}
              <ShellLink href={studioProjectPath(orgSlug, projectId, 'code', { file: `judges/${one.name}.yaml` })} className={LINK} data-judge-file={one.name}>{t('studio.judges.inProject.file', { file: `judges/${one.name}.yaml` })}</ShellLink>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** A version of before, to read and to bring back. Bringing it back is a new version, so nothing is lost. */
function OldVersion({ client, orgId, judge, version, mayEdit, onBack, onClose }: { client: StudioClient; orgId: string; judge: StudioJudgeInfo; version: StudioJudgeVersion; mayEdit: boolean; onBack(version: number): void; onClose(): void }) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.judges.version', { params: { orgId, judgeId: judge.id, version: version.version } }, { signal }), [client, orgId, judge.id, version.version])
  const { value, error, again } = useRead(read)
  const { busy, error: refused, run } = useStep(undefined, judgesProblem)
  const once = useOnce()
  const old = value && readFile(value.file)
  return (
    <SettingsDialog
      name="judge-version" wide="lg" scrollBody title={t('studio.judges.versions.of', { title: written(judge.title), version: version.version })} busy={busy !== null} onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.close')}</SecondaryButton>
          {mayEdit && value && (
            <PrimaryButton
              disabled={busy !== null} data-bring-back=""
              onClick={() => void run('back', async () => {
                const body = { base: judge.version, file: cleaned(draftOf(value.file)) as unknown as Record<string, unknown>, note: t('studio.judges.versions.backNote', { version: version.version }) }
                const now = await once(body, (idempotencyKey) => client.call('studio.judges.write', { params: { orgId, judgeId: judge.id }, body }, { idempotencyKey }))
                onBack(now.judge.version)
              })}
            >
              {t('studio.judges.versions.back')}
            </PrimaryButton>
          )}
        </>
      }
    >
      {error !== null && <Problem error={error} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.judges.reading')} />}
      {old && <JudgeFacts judge={old} code={value?.code?.text} />}
      <Refused error={refused} />
    </SettingsDialog>
  )
}

/** For a judge that only the package of this project has. */
export function OwnJudge({ judge, file, orgSlug, projectId, mayEdit, heading, isBusy, onKeep }: { judge: StudioProjectJudge; file: Record<string, unknown> | null; orgSlug: string; projectId: string; mayEdit: boolean; heading: RefObject<HTMLHeadingElement>; isBusy: boolean; onKeep(name: string, draft: Draft): void }) {
  const { t } = useTranslation()
  const read = file && readFile(file)
  return (
    <Card name="own" title={written(judge.title ?? judge.name)} heading={heading}>
      <p className="text-label-sm text-secondary">{t('studio.judges.own.about')}</p>
      {read ? <JudgeFacts judge={read} /> : <p>{t('studio.judges.unreadable')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {mayEdit && read && read.kind !== 'code' && file && file.ready === undefined && <PrimaryButton disabled={isBusy} onClick={() => onKeep(judge.name, draftOf(file))} data-keep-judge={judge.name}>{t(isBusy ? 'studio.judges.saving' : 'studio.judges.own.keep')}</PrimaryButton>}
        <ShellLink href={studioProjectPath(orgSlug, projectId, 'code', { file: `judges/${judge.name}.yaml` })} className={LINK} data-judge-file={judge.name}>{t('studio.judges.inProject.file', { file: `judges/${judge.name}.yaml` })}</ShellLink>
      </div>
    </Card>
  )
}
