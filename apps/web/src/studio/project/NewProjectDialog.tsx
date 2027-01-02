/** Makes a project: its name, and what it begins with, which is nothing, a template (STU-4, TMS-2) or a file (FLW-8). */
import { startOf } from '@nexgile/agent-spec/cut'
import { Suspense, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PROJECT_LIMITS, type StudioProjectAccessKind, type StudioTextInfo } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useGap } from '../gaps'
import { FieldMissing } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { studioProjectPath, studioStorePath } from '../paths'
import { FIELD } from '../release/parts'
import { studioProblem } from '../studio-errors'
import { ProposedTexts } from '../texts/ProposedTexts'
import { textProblem } from '../texts/text-words'
import { UnitChoice, useUnitsAnswer } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'
import { BEGINNINGS, filesOf, type Beginning } from './beginning'
import { nameOf } from './name'
import type { FileToBeginWith } from '../as-file/FileBeginning'

/** Few projects begin with a file, so its readers are loaded when somebody asks for them. */
const FileBeginning = lazyPart(() => import('../as-file/FileBeginning').then(({ FileBeginning: choice }) => ({ default: choice })))

const OPTION = 'flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent'

/** `file`: what a person sees who begins with a file. Without it there is no such beginning. */
export function BeginningChoice<Chosen extends Beginning | 'file'>({ chosen, disabled, onChoose, file }: { chosen: Chosen; disabled: boolean; onChoose(beginning: Chosen): void; file?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const option = (one: Beginning | 'file', title: string, about: ReactNode) => (
    <label key={one} className={OPTION}>
      <input type="radio" name={`${id}-beginning`} value={one} checked={chosen === one} onChange={() => onChoose(one as Chosen)} aria-labelledby={`${id}-${one}`} aria-describedby={`${id}-${one}-text`} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
      <span className="min-w-0 wrap-anywhere">
        <span id={`${id}-${one}`} className="block font-medium">{title}</span>
        <span id={`${id}-${one}-text`} className="block text-secondary">{about}</span>
      </span>
    </label>
  )
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-hint`} disabled={disabled} data-studio-beginning={chosen}>
      <legend className="text-label-sm font-medium">{t('studio.templates.heading')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.templates.hint')}</p>
      {(Object.keys(BEGINNINGS) as Beginning[]).map((one) => {
        const { title, text, when, whenNot } = BEGINNINGS[one]
        const words = (
          <>
            {t(text)}
            {when && <span className="mt-1 block"><span className="font-medium text-foreground">{t('studio.templates.when')}</span> {t(when)}</span>}
            {whenNot && <span className="block"><span className="font-medium text-foreground">{t('studio.templates.whenNot')}</span> {t(whenNot)}</span>}
          </>
        )
        if (one !== 'empty' || file === undefined) return option(one, t(title), words)
        return [option(one, t(title), words), option('file', t('studio.templates.file.title'), t('studio.templates.file.text')), chosen === 'file' && <div key="chosen-file" className="min-w-0 ps-3 sm:ps-9">{file}</div>]
      })}
    </fieldset>
  )
}

/** Who sees the project from its first moment (ORG-1). Null: the person did not choose, so it is as the organisation says. */
function WhoSees({ client, orgId, chosen, disabled, onChoose }: { client: StudioClient; orgId: string; chosen: StudioProjectAccessKind | null; disabled: boolean; onChoose(access: StudioProjectAccessKind): void }) {
  const { t } = useTranslation()
  const id = useId()
  const read = useCallback((signal: AbortSignal) => client.call('studio.access.settings', { params: { orgId } }, { signal }), [client, orgId])
  const answer = useRead(read)
  // Without an answer nothing is offered that may not be so: the service makes it as the organisation says
  const now = chosen ?? answer.value?.newProjects
  if (!now) return <FieldMissing answer={answer} label={t('studio.access.who.label')} />
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{t('studio.access.who.label')}</label>
      <select id={id} value={now} disabled={disabled} onChange={(event) => onChoose(event.target.value as StudioProjectAccessKind)} className={`${FIELD} h-10`} data-new-project-access="">
        <option value="everyone">{t('studio.access.who.everyone')}</option>
        <option value="people">{t('studio.access.who.onlyMe')}</option>
      </select>
    </div>
  )
}

export function NewProjectDialog({ client, orgId, orgSlug, onClose }: { client: StudioClient; orgId: string; orgSlug: string; onClose(): void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState('')
  const [beginning, setBeginning] = useState<Beginning | 'file'>('empty')
  const canTakeIn = useGap('flw', orgId)
  const [file, setFile] = useState<FileToBeginWith | null>(null)
  /** Why it cannot begin with the file, or that there is none yet. */
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  /** The file is still read and looked at. A press in this time is kept, and the project is made when that is over. */
  const [isReading, setReading] = useState(false)
  const [isKept, setKept] = useState(false)
  /** The name that came with a file: another file brings another one, and what the person wrote stays. */
  const suggested = useRef('')
  const [access, setAccess] = useState<StudioProjectAccessKind | null>(null)
  /** Where it belongs. Undefined: the person did not say it. */
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const { personal } = useCurrentOrg()
  const hasAccess = useGap('org', orgId) && !personal
  const hasTexts = useGap('lib', orgId)
  const units = useUnitsAnswer(client)
  /** The texts that the organisation proposes for it, and those of them that the person does not want. */
  const [proposed, setProposed] = useState<readonly StudioTextInfo[]>([])
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set())
  /** Goes up when the service refused them: one of them is another one meanwhile, or gone. */
  const [round, setRound] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const [isMissing, setIsMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  // The same project for a second press after a lost answer, and a new one for another name or beginning
  const once = useOnce()
  const press = usePress()
  const begin = (next: FileToBeginWith | null, isBeingRead: boolean) => {
    setFile(next)
    setReading(isBeingRead)
    setFileProblem(null)
    const name = startOf(nameOf(next?.title ?? ''), STUDIO_PROJECT_LIMITS.title)
    if (name === '') return
    // The state is set later than this line, and the last suggestion is another one by then
    const last = suggested.current
    setTitle((now) => (now === last ? name : now))
    suggested.current = name
    setIsMissing(false)
  }
  const make = async () => {
    const wanted = nameOf(title)
    if (busy) return
    const withFile = beginning === 'file'
    // Its name may come with the file, so nothing else is asked for before that
    if (withFile && !file && isReading) return setKept(true)
    setIsMissing(wanted === '')
    setFileProblem(withFile && !file ? t('studio.asFile.missing') : null)
    if (withFile && !file) return document.querySelector<HTMLElement>('[data-take-in-choose]')?.focus()
    if (wanted === '') return field.current?.focus()
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const refused = withFile ? await file!.refused?.() : null
      if (refused) {
        setFileProblem(refused)
        return setBusy(false)
      }
      const files = beginning === 'file' ? file!.files(wanted) : await filesOf(beginning, wanted)
      const message = beginning === 'file' ? startOf(t('studio.asFile.take.message', { name: file!.name }), 500) : beginning === 'empty' ? '' : t('studio.templates.message', { template: t(BEGINNINGS[beginning].title) })
      const texts = proposed.filter(({ id }) => !without.has(id)).map(({ id, version, proposed: read }) => ({ textId: id, version, read }))
      const body = { title: wanted, files, message, ...(access && { access }), ...(unitId !== undefined && { unitId }), ...(texts.length > 0 && { texts }) }
      const { id } = await once(body, (idempotencyKey) => client.call('studio.projects.create', { params: { orgId }, body }, { idempotencyKey }))
      const view = beginning === 'file' ? await file!.made(id) : undefined
      if (now.isThere()) navigateShell(studioProjectPath(orgSlug, id, view))
    } catch (caught) {
      setError(caught)
      setBusy(false)
      setRound((last) => last + 1)
      now.failed(caught)
    }
  }
  const makeNow = useRef(make)
  makeNow.current = make
  useEffect(() => {
    if (!isKept || (!file && isReading)) return
    setKept(false)
    // Refused or stopped: the words for that stand at the file already
    if (file) void makeNow.current()
  }, [isKept, file, isReading])
  const problem = error === null ? null : proposed.length > without.size ? textProblem(t, error) : studioProblem(error)
  return (
    <SettingsDialog
      name="studio-new-project"
      title={t('studio.projects.new')}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || isKept}>{t('studio.projects.make')}</PrimaryButton></>}
    >
      <TextField
        ref={field} id="studio-project-title" label={t('studio.projects.title')} hint={t('studio.projects.titleHint')} value={title} maxLength={STUDIO_PROJECT_LIMITS.title} dir="auto" autoFocus autoComplete="off"
        error={isMissing ? t('studio.projects.titleMissing') : null} onChange={(event) => { setTitle(event.target.value); setIsMissing(false) }}
      />
      {hasAccess && <UnitChoice units={units} value={unitId} onChange={setUnitId} disabled={busy} hint={t('studio.unit.belongs.hint')} />}
      {hasAccess && <WhoSees client={client} orgId={orgId} chosen={access} disabled={busy} onChoose={setAccess} />}
      {hasTexts && <ProposedTexts client={client} orgId={orgId} units={units.value} unitId={unitId} round={round} without={without} disabled={busy} onWithout={setWithout} onProposed={setProposed} />}
      <p className="text-label-sm text-secondary">{t('studio.templates.more')} <ShellLink href={studioStorePath(orgSlug)} className="font-medium text-accent underline underline-offset-2" data-new-project-store="">{t('studio.home.toStore')}</ShellLink></p>
      <BeginningChoice
        chosen={beginning} disabled={busy || isKept} onChoose={(next) => { setBeginning(next); setFile(null); setReading(false); setKept(false); setFileProblem(null) }}
        file={canTakeIn ? (
          <div className="flex min-w-0 flex-col gap-2">
            <Suspense fallback={<LoadingRows label={t('studio.asFile.opening')} />}><FileBeginning disabled={busy || isKept} onReady={begin} /></Suspense>
            <p role="status" className="text-label-sm empty:sr-only" data-file-kept="">{isKept ? t('studio.asFile.kept') : ''}</p>
            {fileProblem && <p role="alert" className="text-label-sm text-destructive" data-file-problem="">{fileProblem}</p>}
          </div>
        ) : undefined}
      />
      {problem && !problem.silent && <RequestError problem={problem} />}
    </SettingsDialog>
  )
}
