/**
 * Takes skills in that somebody else has written (LIB-2): from a file, or from a folder of a connected repository. What is in them stands here
 * before anything is stored, and then each one waits in the library until somebody approves it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MOST_FILE_BYTES } from '@nexgile/agent-spec/as-file'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { STUDIO_SKILL_LIMITS as L, type StudioSkill, type StudioSkillInfo } from '@nexgile/platform-client'
import { useNoneWords } from '../../cloud/repository-rights/my-rights'
import { formatBytes, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { settingsPath } from '../../settings/registry'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { PickFile } from '../as-file/PickFile'
import { refusedWords } from '../as-file/taking'
import { LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRepositories } from '../git/ConnectForm'
import { choicesOf, cleanFolder, type Choice as GitChoice } from '../git/model'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { FIELD, LABEL, useStep } from '../release/parts'
import { UnitField } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'
import { FoundList, type Outcome } from './FoundList'
import { Refused } from './parts'
import type { SkillsInFile } from './reading'
import { skillProblem } from './skill-words'
import { startReading, type SkillReader } from './start-reading'
import { askedFor, candidatesOfFile, candidatesOfRepository, choiceFault, firstChoice, type Candidate, type Choice } from './taking-in'

export interface TakeInProps {
  client: StudioClient
  /** Something came in: the list is read again. */
  onTaken(): void
  /** `id`: the one skill that came in, when there was only one. */
  onClose(id: string | null): void
}

/** What was found, what the person has chosen of it, and what became of it. */
function useChosen(client: StudioClient, onTaken: () => void) {
  const { orgId } = useCurrentOrg()
  const [candidates, setCandidates] = useState<readonly Candidate[]>([])
  const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(new Map())
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(new Map())
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const [isAsked, setAsked] = useState(false)
  const [isSending, setSending] = useState(false)
  /** What was refused can come in now. */
  const chooseUnit = (id: UnitId | undefined): void => {
    setUnitId(id)
    setOutcomes((before) => new Map([...before].filter(([, { is }]) => is === 'in')))
  }
  const running = useRef(false)
  const once = useOnce()
  const show = useCallback((next: readonly Candidate[]) => {
    setCandidates(next)
    setChoices(new Map(next.map((one) => [one.key, firstChoice(one)])))
    setOutcomes(new Map())
    setAsked(false)
  }, [])
  const open = candidates.filter(({ key }) => choices.get(key)?.isChosen && outcomes.get(key)?.is !== 'in')
  const send = async (): Promise<void> => {
    setAsked(true)
    if (running.current || open.length === 0 || open.some((one) => choiceFault(choices.get(one.key)!, one) !== null)) return
    running.current = true
    setSending(true)
    let came = 0
    // One after the other: each one that is in stays in, also when the next one is refused
    for (const candidate of open) {
      const asked = askedFor(candidate, choices.get(candidate.key)!, unitId)
      let outcome: Outcome
      try {
        const skill: StudioSkill = asked.kind === 'create'
          ? await once(asked, (idempotencyKey) => client.call('studio.skills.create', { params: { orgId }, body: asked.body }, { idempotencyKey }))
          : await once(asked, (idempotencyKey) => client.call('studio.skills.write', { params: { orgId, textId: asked.textId }, body: asked.body }, { idempotencyKey }))
        outcome = { is: 'in', skill, isNew: asked.kind === 'create' || skill.versions[0]!.version > asked.body.base }
        came++
      } catch (error) {
        outcome = { is: 'refused', error }
      }
      setOutcomes((before) => new Map(before).set(candidate.key, outcome))
    }
    running.current = false
    setSending(false)
    if (came > 0) onTaken()
  }
  const isDone = candidates.length > 0 && open.length === 0 && [...outcomes.values()].some(({ is }) => is === 'in')
  const first = [...outcomes.values()].find((one) => one.is === 'in')
  const isNew = candidates.some(({ key }) => choices.get(key)?.isChosen && choices.get(key)?.as === 'own')
  return { candidates, choices, outcomes, unitId, chooseUnit, isNew, isAsked, isSending, isDone, open: open.length, show, send, only: candidates.length === 1 && first?.is === 'in' ? first.skill.skill.id : null, choose: (key: string, choice: Choice) => setChoices((before) => new Map(before).set(key, choice)) }
}
type Chosen = ReturnType<typeof useChosen>

/** What both dialogs share: the list below the place it comes from, and the button. */
function TakeIn({ client, name, title, about, chosen, busy, onClose, beside, children }: { client: StudioClient; name: string; title: string; about: string; chosen: Chosen; busy: boolean; onClose(id: string | null): void; beside?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  const { candidates, choices, outcomes, unitId, chooseUnit, isNew, isAsked, isSending, isDone, open } = chosen
  const said = useRef<HTMLParagraphElement>(null)
  // The button that was pressed is gone. On its way to the title the focus would cut the sentence off, so it comes to the sentence
  useEffect(() => { if (isDone && isFocusLost()) said.current?.focus() }, [isDone])
  return (
    <SettingsDialog
      name={name} title={title} wide="lg" scrollBody busy={isSending} onClose={() => onClose(chosen.only)} onSubmit={() => { if (!busy && !isDone) void chosen.send() }}
      actions={isDone ? <PrimaryButton onClick={() => onClose(chosen.only)} data-take-in-done="">{t(chosen.only === null ? 'common.close' : 'studio.skills.takeIn.toIt')}</PrimaryButton> : (
        <>
          <SecondaryButton onClick={() => onClose(null)} disabled={isSending}>{t('common.cancel')}</SecondaryButton>
          {candidates.length > 0 && <PrimaryButton type="submit" disabled={isSending || busy || open === 0} aria-busy={isSending} data-take-in-send={open}>{isSending ? t('studio.skills.takeIn.sending') : t('studio.skills.takeIn.send', { count: open, number: formatNumber(open) })}</PrimaryButton>}
        </>
      )}
    >
      <p className="text-label-sm text-secondary">{about}</p>
      {children}
      {candidates.length > 0 && (
        <div className="flex min-w-0 flex-col gap-3">
          {beside}
          {isNew && !isDone && <UnitField client={client} value={unitId} onChange={chooseUnit} disabled={isSending} hint={t('studio.unit.place.text.skill')} />}
          <FoundList candidates={candidates} choices={choices} onChoose={chosen.choose} outcomes={outcomes} isAsked={isAsked} disabled={isSending} />
        </div>
      )}
      <SaidHere isResult>{isDone && <p ref={said} tabIndex={-1} className="text-label-sm font-medium outline-none" data-take-in-said="">{t('studio.skills.takeIn.waits')}</p>}</SaidHere>
    </SettingsDialog>
  )
}

const TAKES = '.zip,.tar.gz,.tgz,.gz,.tar,.md,.skill'

type FileState = { is: 'nothing' } | { is: 'reading' | 'unreadable' | 'stopped'; name: string } | { is: 'read'; name: string; found: SkillsInFile } | { is: 'failed'; name: string; error: unknown }

function fileRefused(t: ReturnType<typeof useTranslation>['t'], found: Extract<SkillsInFile, { ok: false }>): string {
  switch (found.why) {
    case 'no_skill': return t('studio.skills.takeIn.noSkill')
    case 'other': return t('studio.skills.takeIn.otherKind')
    case 'leaves': return t('studio.skills.takeIn.leaves', { file: found.file })
    default: return refusedWords(t, { ok: false, why: found.why })
  }
}

export function ZipDialog({ client, skills, onTaken, onClose, start = startReading }: TakeInProps & { /** The library, to say what it has already. */ skills: readonly StudioSkillInfo[]; start?: () => SkillReader }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const reader = useRef<SkillReader | null>(null)
  /** The last file that was chosen: what is read of an earlier one comes too late. */
  const last = useRef<File | null>(null)
  const [state, setState] = useState<FileState>({ is: 'nothing' })
  const [isMany, setMany] = useState(false)
  const chosen = useChosen(client, onTaken)
  useEffect(() => () => reader.current?.close(), [])
  const read = async (file: File) => {
    last.current = file
    const { name } = file
    const isLast = () => last.current === file
    chosen.show([])
    if (file.size > MOST_FILE_BYTES) return setState({ is: 'read', name, found: { ok: false, why: 'too_large' } })
    setState({ is: 'reading', name })
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      return isLast() && setState({ is: 'unreadable', name })
    }
    let found: SkillsInFile | null
    try {
      reader.current ??= start()
      found = await reader.current.read({ name, bytes })
    } catch {
      return isLast() && setState({ is: 'stopped', name })
    }
    if (!found || !isLast()) return
    try {
      const names = new Set(found.ok ? found.skills.map((one) => one.name) : [])
      const has = await Promise.all(skills.filter((one) => names.has(one.name)).map(({ id }) => client.call('studio.skills.get', { params: { orgId, textId: id }, query: {} })))
      if (!isLast()) return
      if (found.ok) chosen.show(candidatesOfFile(name.slice(0, L.zipName), found.skills, new Map(has.map((one) => [one.skill.name, one]))))
      setState({ is: 'read', name, found })
    } catch (error) {
      if (isLast()) setState({ is: 'failed', name, error })
    }
  }
  const again = () => { if (last.current) void read(last.current) }
  const isNamed = state.is !== 'nothing'
  return (
    <TakeIn
      client={client} name="studio-skill-zip" title={t('studio.skills.takeIn.zipTitle')} about={t('studio.skills.takeIn.about')} chosen={chosen} busy={state.is === 'reading'} onClose={onClose}
      beside={state.is === 'read' && state.found.ok && state.found.hidden > 0 && <p className="text-label-sm text-secondary">{t('studio.asFile.hidden', { count: state.found.hidden, number: formatNumber(state.found.hidden) })}</p>}
    >
      <PickFile accept={TAKES} hint={t('studio.skills.takeIn.zipHint', { max: formatBytes(MOST_FILE_BYTES) })} disabled={chosen.isSending} onFiles={(files) => { setMany(files.length > 1); if (files.length === 1) void read(files[0]!) }}>{t(isNamed ? 'studio.asFile.chooseOther' : 'studio.asFile.choose')}</PickFile>
      <SaidHere>
        {isMany && <p className="text-label-sm">{t('studio.skills.takeIn.oneOnly')}</p>}
        {state.is === 'read' && <p dir="auto" className="text-label font-medium wrap-anywhere" data-take-in-read={state.found.ok ? state.found.skills.length : state.found.why}>{t('studio.asFile.read', { name: state.name })}</p>}
      </SaidHere>
      {state.is === 'reading' && <Reading text={t('studio.asFile.reading', { name: state.name })} />}
      {state.is === 'read' && !state.found.ok && <Notice><p data-take-in-refused={state.found.why}>{fileRefused(t, state.found)}</p></Notice>}
      {(state.is === 'unreadable' || state.is === 'stopped') && (
        <div className="flex flex-col items-start gap-2" data-take-in-refused={state.is}>
          <Notice>{t(state.is === 'stopped' ? 'studio.asFile.failed.stopped' : 'studio.asFile.failed.unreadable')}</Notice>
          <SecondaryButton onClick={again}>{t('common.retry')}</SecondaryButton>
        </div>
      )}
      {state.is === 'failed' && <Problem error={state.error} onRetry={again} />}
    </TakeIn>
  )
}

const SELECT = `${FIELD} h-9 w-full text-label-sm`

export function GitDialog({ client, onTaken, onClose }: TakeInProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const chosen = useChosen(client, onTaken)
  const [search, setSearch] = useState('')
  const { shown, error, again } = useRepositories(client, orgId, search)
  const [repository, setRepository] = useState<GitChoice | null>(null)
  const [folder, setFolder] = useState('')
  const [ref, setRef] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [seen, setSeen] = useState<{ commit: string; url: string | null; isMore: boolean } | null>(null)
  const look = useStep(undefined, skillProblem)
  const found = useMemo(() => (shown ? choicesOf(shown.repositories, null).filter(({ refused }) => refused !== 'plain') : []), [shown])
  /** The one that was chosen stays when the next search does not find it. */
  const choices = repository && !found.some(({ id: one }) => one === repository.id) ? [repository, ...found] : found
  const isNone = shown !== null && !shown.isLong && choices.length === 0
  const forThem = useNoneWords(orgId)
  const isBusy = look.busy !== null
  const change = (set: (text: string) => void) => (text: string) => {
    set(text)
    setMissing(false)
    setSeen(null)
    chosen.show([])
  }
  const lookThere = () => {
    setMissing(repository === null)
    if (repository === null || isBusy || chosen.isSending) return
    void look.run('look', async () => {
      const found = await client.call('studio.skills.look', { params: { orgId }, body: { repositoryId: repository.id, folder: cleanFolder(folder), ...(ref.trim() !== '' && { ref: ref.trim() }) } })
      setSeen(found)
      chosen.show(candidatesOfRepository(repository.id, found.commit, found.ref, found.skills))
    })
  }
  return (
    <TakeIn
      client={client} name="studio-skill-git" title={t('studio.skills.takeIn.gitTitle')} about={t('studio.skills.takeIn.gitAbout')} chosen={chosen} busy={isBusy} onClose={onClose}
      beside={seen && (
        <p className="text-label-sm text-secondary" data-press-result="" data-git-commit={seen.commit}>
          {t('studio.skills.takeIn.commit', { commit: seen.commit.slice(0, 7) })}{seen.url !== null && <> <a href={seen.url} target="_blank" rel="noreferrer noopener" className={`${LINK} underline underline-offset-2`}>{t('studio.skills.source.open')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></>}
          {seen.isMore && <> {t('studio.skills.takeIn.more', { count: chosen.candidates.length, number: formatNumber(chosen.candidates.length) })}</>}
        </p>
      )}
    >
      {error !== null && !shown && <Problem error={error} onRetry={again} />}
      {!shown && error === null && <Reading text={t('studio.git.form.reading')} />}
      {isNone && <Notice tone="info">{forThem ? t(forThem.sentence) : <>{t('studio.skills.takeIn.noRepository')} <ShellLink href={settingsPath(slug, 'git')} className={LINK}>{t('studio.git.form.settings')}</ShellLink></>}</Notice>}
      {shown && !isNone && (
        // Enter in one of its fields looks there, but not in the search. In the list below it, Enter takes in what is chosen
        <div className="flex min-w-0 flex-col gap-4" onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement && event.target.type !== 'search') { event.preventDefault(); lookThere() } }}>
          {shown.isLong && (
            <TextField id={`${id}-search`} type="search" label={t('studio.git.form.search')} hint={error === null ? t('studio.git.form.searchHint', { count: found.length }) : undefined} error={error === null ? null : t('studio.git.form.searchFailed')} value={search} maxLength={100} disabled={isBusy || chosen.isSending} autoComplete="off" spellCheck={false} className="min-w-0" onChange={(event) => setSearch(event.target.value)} data-search-repositories="" />
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-repository`} className={LABEL}>{t('studio.git.form.repository')}</label>
            <select id={`${id}-repository`} value={repository?.id ?? ''} disabled={isBusy || chosen.isSending} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-missing` : undefined} onChange={({ target }) => change(() => setRepository(choices.find(({ id: one }) => one === target.value) ?? null))(target.value)} className={SELECT} data-choose-repository="">
              <option value="">{t('studio.git.form.choose')}</option>
              {choices.map(({ id: one, name }) => <option key={one} value={one}>{name}</option>)}
            </select>
            {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('studio.git.form.repositoryMissing')}</p>}
          </div>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <TextField id={`${id}-folder`} label={t('studio.git.form.folder')} hint={t('studio.skills.takeIn.folderHint')} value={folder} maxLength={L.folder} disabled={isBusy || chosen.isSending} autoComplete="off" spellCheck={false} dir="ltr" className="min-w-0 font-mono" onChange={({ target }) => change(setFolder)(target.value)} data-git-folder="" />
            <TextField id={`${id}-ref`} label={t('studio.skills.takeIn.ref')} hint={t('studio.skills.takeIn.refHint')} value={ref} maxLength={L.ref} disabled={isBusy || chosen.isSending} autoComplete="off" spellCheck={false} dir="ltr" className="min-w-0 font-mono" onChange={({ target }) => change(setRef)(target.value)} data-git-ref="" />
          </div>
          <SecondaryButton onClick={lookThere} disabled={isBusy || chosen.isSending} aria-busy={isBusy} className="self-start" data-git-look="">{t(isBusy ? 'studio.skills.takeIn.looking' : 'studio.skills.takeIn.look')}</SecondaryButton>
        </div>
      )}
      {isBusy && <Reading text={t('studio.skills.takeIn.looking')} />}
      <Refused error={look.error} />
    </TakeIn>
  )
}
