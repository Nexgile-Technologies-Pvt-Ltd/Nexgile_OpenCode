/**
 * Takes a ready skill (BLD-6): into a project, or a branch of it (BLD-8), where the person says which agents read it, or into the library, where somebody else approves it first. What comes in is a copy that
 * belongs to them. The dialog says what an agent of the project cannot do yet and the skill needs, and afterwards where it is and how to use it.
 */
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { lookedFor, written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, studioRightAllows, type StudioBranch, type StudioProject, type StudioReadySkill, type StudioReadySkillOne, type StudioReadyTake, type StudioReadyTakeInto } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { reasonOf } from '../../../shell/errors'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem, Reading } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import { useGap } from '../../gaps'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { studioNewerReadyPath, studioProjectPath, studioSkillPath } from '../../paths'
import { FIELD, LABEL, useStep } from '../../release/parts'
import { Readers } from '../../texts/ProjectTextsDialog'
import { newReaders, startOf, type Reader, type Reading as Read } from '../../texts/taking'
import { UnitField } from '../../units/Belongs'
import type { UnitId } from '../../units/unit-words'
import { Refused } from '../parts'
import { BranchField } from './BranchField'
import { LastChange, sharesTitle } from '../same-title'
import { inProjectProblem, skillProblem } from '../skill-words'
import { freeName, lacksWords, LANGUAGE, type ReadyLanguage } from './ready-words'

type Where = 'project' | 'library'
const WHERE = { project: 'studio.skills.ready.take.project', library: 'studio.skills.ready.take.library' } as const satisfies Record<Where, string>
/** With more projects than these, there is a search. */
const FEW = 8
/** Projects that the list shows at once. The search finds the others. */
const MOST = 50
const NAME = /^[a-z][a-z0-9-]{0,63}$/

/** The projects that the person may change. Whoever comes out of one of them, or out of a branch of it (`from`), finds it chosen. */
function Projects({ client, from, chosen, onChoose, disabled }: { client: StudioClient; from: string | null; chosen: string | null; onChoose(project: StudioProject): void; disabled: boolean }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [words, setWords] = useState('')
  const { value, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.projects.list', { params: { orgId } }, { signal }), [client, orgId]))
  const all = useMemo(() => (value?.projects ?? []).filter((project) => studioRightAllows(project, 'studio.package.edit')), [value])
  const isShared = useMemo(() => sharesTitle(all), [all])
  const start = useRef(from)
  // a branch is not in the list: its main one is
  const isBranch = from !== null && value !== null && !value.projects.some((one) => one.id === from)
  const { value: around } = useRead(useMemo(() => (isBranch ? (signal: AbortSignal) => client.call('studio.branches.list', { params: { orgId, projectId: from } }, { signal }) : null), [client, orgId, from, isBranch]))
  const main = isBranch ? around?.branches.find((branch) => branch.isMain)?.id : from
  useEffect(() => {
    if (!value || start.current === null || main === undefined) return
    const project = all.find((one) => one.id === main)
    start.current = null
    if (project) onChoose(project)
  }, [value, all, main, onChoose])
  if (error !== null) return <Problem error={error} reading={reading} onRetry={again} />
  if (!value) return <Reading text={t('studio.skills.share.reading')} />
  if (all.length === 0) return <p className="text-label-sm" data-take-no-project="">{t('studio.skills.ready.take.noProject')}</p>
  const found = all.filter(({ title }) => lookedFor(title).includes(lookedFor(words.trim())))
  const shown = found.slice(0, MOST)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p id={`${id}-which`} className={LABEL}>{t('studio.skills.ready.take.which')}</p>
      {all.length > FEW && (
        <input type="search" aria-label={t('studio.skills.ready.take.find')} placeholder={t('studio.skills.ready.take.find')} dir="auto" autoComplete="off" value={words} disabled={disabled} onChange={({ target }) => setWords(target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} className={`${FIELD} mb-1 h-9 w-full max-sm:h-11`} data-take-find="" />
      )}
      <div role="radiogroup" aria-labelledby={`${id}-which`} className="flex max-h-48 min-w-0 flex-col overflow-y-auto rounded-md border border-border py-1" data-take-projects={found.length}>
        {shown.map((project) => (
          <label key={project.id} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 px-3 py-1 text-label-sm hover:bg-fill-hover">
            <input type="radio" name={`${id}-project`} checked={chosen === project.id} disabled={disabled} onChange={() => onChoose(project)} className="size-4 shrink-0" data-take-project={project.id} />
            <span className="min-w-0">
              <span dir="auto" className="block wrap-anywhere">{written(project.title)}</span>
              {isShared(project) && <LastChange project={project} />}
            </span>
          </label>
        ))}
        {found.length === 0 && <p className="px-3 py-1.5 text-label-sm text-secondary">{t('studio.skills.share.noneLeft')}</p>}
        {found.length > MOST && <p className="px-3 py-1.5 text-label-sm text-secondary">{t('studio.asFile.more', { count: found.length - MOST, number: formatNumber(found.length - MOST) })}</p>}
      </div>
    </div>
  )
}

type Done = { in: 'project'; project: StudioProject; branch: StudioBranch; version: number; readers: Array<{ id: string; title: string }> } | { in: 'library'; id: string }

/** Where it is now, and the way to use it. */
function IsThere({ done, title }: { done: Done; title: string }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const hasChat = useGap('cht', orgId)
  // the form that the person came with is gone
  const said = useRef<HTMLParagraphElement>(null)
  useEffect(() => said.current?.focus(), [])
  const reader = done.in === 'project' ? done.readers[0] : undefined
  return (
    <div className="flex min-w-0 flex-col items-start gap-3" data-ready-taken={done.in}>
      <p ref={said} tabIndex={-1} className="text-label font-medium outline-none wrap-anywhere">
        {done.in === 'library' ? t('studio.skills.ready.taken.library', { title }) : t(done.branch.isMain ? 'studio.skills.ready.taken.project' : 'studio.skills.ready.taken.branch', { title, project: written(done.project.title), branch: done.branch.name, version: formatNumber(done.version) })}
      </p>
      {done.in === 'project' && <p className="text-label-sm text-secondary wrap-anywhere">{done.readers.length === 0 ? t('studio.skills.ready.taken.nobody') : t('studio.skills.ready.taken.readers', { count: done.readers.length, names: formatList(done.readers.map((one) => written(one.title))) })} {t('studio.skills.ready.taken.release')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {done.in === 'library' ? <ShellLink href={studioSkillPath(slug, done.id)} className={`${PRIMARY_BUTTON_CLASS} inline-flex items-center`} data-taken-open="">{t('studio.skills.ready.taken.look')}</ShellLink> : (
          <>
            {reader && hasChat && <ShellLink href={studioProjectPath(slug, done.branch.id, 'try', { chat: 'new', agent: reader.id })} className={`${PRIMARY_BUTTON_CLASS} inline-flex items-center`} data-taken-try="">{t('studio.skills.ready.taken.try')}</ShellLink>}
            <ShellLink href={studioProjectPath(slug, done.branch.id)} className={`${SECONDARY_BUTTON_CLASS} inline-flex items-center`} data-taken-open="">{t('studio.skills.ready.taken.open')}</ShellLink>
          </>
        )}
      </div>
    </div>
  )
}

export interface TakeDialogProps {
  client: StudioClient
  skill: StudioReadySkill
  one: StudioReadySkillOne
  /** The language of the words around it, and the one that the person looked at. */
  words: ReadyLanguage
  language: ReadyLanguage
  /** The project, or the branch of one, out of which the person came. */
  from: string | null
  onTaken(): void
  onClose(): void
}

export function TakeDialog({ client, skill, one, words, language: first, from, onTaken, onClose }: TakeDialogProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const [where, setWhere] = useState<Where>('project')
  const [language, setLanguage] = useState(first)
  const [project, setProject] = useState<StudioProject | null>(null)
  /** Undefined: its branches are being read. Null: the person may change none of them. */
  const [branch, setBranch] = useState<StudioBranch | null | undefined>(undefined)
  /** Null: the name that the ready skill has, or a free one like it. */
  const [name, setName] = useState<string | null>(null)
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const [reading, setReading] = useState<Read | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [isMissing, setMissing] = useState(false)
  /** What stands for the branch in every route. */
  const projectId = project && branch ? branch.id : null
  const { again, reading: isLooking, ...answer } = useRead(useMemo(() => (projectId === null ? null : (signal: AbortSignal) => client.call('studio.readySkills.readers', { params: { orgId, projectId } }, { signal }).then((there) => ({ ...there, projectId }))), [client, orgId, projectId]))
  const kept = useKeptAnswer({ ...answer, reading: isLooking })
  const there = kept.value?.projectId === projectId ? kept.value : null
  const chooseBranch = useCallback((next: StudioBranch | null) => { setBranch(next); setReading(null); setName(null) }, [])
  /** Somebody has protected the branch meanwhile: they are read again. */
  const [round, setRound] = useState(0)
  const once = useOnce()
  const problemOf = where === 'project' ? inProjectProblem : skillProblem
  const { busy, error, run } = useStep(undefined, problemOf)
  const { title } = skill.words[words]
  const isBusy = busy !== null
  const taken = where === 'project' ? there?.names ?? [] : []
  const asksName = name !== null || taken.includes(skill.id)
  const wanted = name ?? freeName(skill.id, taken)
  const isBadName = asksName && (!NAME.test(wanted) || taken.includes(wanted))
  const readers = useMemo((): Reader[] => (there?.agents ?? []).map(({ id: agent, title: called, always, whenNeeded, callsTools }) => ({ id: agent, title: called, reads: always.includes(wanted) ? 'always' : whenNeeded.includes(wanted) ? 'when_needed' : null, callsTools })), [there, wanted])
  const chosen = reading ?? startOf(readers, false)
  const { agents, always } = newReaders(readers, chosen)
  const lacking = (there?.agents ?? []).filter((agent) => agents.includes(agent.id) || always.includes(agent.id)).flatMap((agent) => {
    const lacks = lacksWords(t, skill.needs, agent)
    return lacks.length > 0 ? [{ id: agent.id, title: agent.title, lacks }] : []
  })
  const older = where === 'project' ? one.copies.find((copy) => copy.in === 'project' && copy.id === projectId) : one.copies.find((copy) => copy.in === 'library')
  const canSend = where === 'library' || (there !== null && there.mayChange && branch?.mayChange === true)

  const intoProject = async (to: StudioBranch, base: number) => {
    const body: StudioReadyTakeInto = {
      readyId: skill.id, version: skill.version, language, base, agents, always, ...(wanted !== skill.id && { name: wanted }),
      message: textStart(t('studio.skills.ready.take.message', { title: skill.words[language].title, version: skill.version }), STUDIO_PROJECT_LIMITS.message),
    }
    const saved = await once({ to: to.id, ...body }, (idempotencyKey) => client.call('studio.readySkills.takeInto', { params: { orgId, projectId: to.id }, body }, { idempotencyKey }))
    setDone({ in: 'project', project: project!, branch: to, version: saved.version.version, readers: readers.filter((reader) => agents.includes(reader.id) || always.includes(reader.id)).map(({ id: agent, title: called }) => ({ id: agent, title: called })) })
  }
  const intoLibrary = async () => {
    const params = { orgId, readyId: skill.id }
    const body: StudioReadyTake = { version: skill.version, language, ...(wanted !== skill.id && { name: wanted }), ...(unitId !== undefined && { unitId }) }
    const { skill: made } = await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.readySkills.take', { params, body }, { idempotencyKey }))
    setDone({ in: 'library', id: made.id })
  }
  const send = () => {
    setMissing(where === 'project' && project === null)
    if (!canSend || isBadName || (where === 'project' && project === null)) return
    void run('take', async () => {
      try {
        await (where === 'project' ? intoProject(branch!, there!.version) : intoLibrary())
        onTaken()
      } catch (caught) {
        const reason = reasonOf(caught)
        if (reason === 'name_taken') setName(freeName(wanted, [wanted, ...taken]))
        // Shows what is true now, beside why nothing was taken
        if (where === 'project' && ['newer_version', 'name_taken', 'no_agent'].includes(reason ?? '')) again()
        if (reason === 'protected') { setBranch(undefined); setRound((last) => last + 1) }
        if (reason === 'newer_ready') onTaken()
        throw caught
      }
    })
  }
  if (done) {
    return (
      <SettingsDialog name="studio-ready-take" title={t('studio.skills.ready.take.title', { title })} wide="lg" scrollBody onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}>
        <IsThere done={done} title={title} />
      </SettingsDialog>
    )
  }
  return (
    <SettingsDialog
      name="studio-ready-take" title={t('studio.skills.ready.take.title', { title })} wide="lg" scrollBody busy={isBusy} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={isBusy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={isBusy || isBadName || (project !== null && !canSend)} aria-busy={isBusy} data-take-send="">{t(where === 'project' ? 'studio.skills.ready.take.intoProject' : 'studio.skills.from.next.take')}</PrimaryButton></>}
    >
      <fieldset className="flex min-w-0 flex-col gap-1" disabled={isBusy}>
        <legend className={`${LABEL} float-start mb-1 w-full`}>{t('studio.skills.ready.take.where')}</legend>
        {(['project', 'library'] as const).map((one) => (
          <label key={one} className="flex min-h-7 min-w-0 items-start gap-2 text-label-sm max-sm:min-h-11">
            <input type="radio" name={`${id}-where`} checked={where === one} onChange={() => { setWhere(one); setName(null); setMissing(false) }} className="mt-0.5 size-4 shrink-0" data-take-where={one} />
            <span className="min-w-0"><span className="font-medium">{t(WHERE[one])}</span> <span className="text-secondary">{t(one === 'project' ? 'studio.skills.ready.take.projectHint' : 'studio.skills.ready.take.libraryHint')}</span></span>
          </label>
        ))}
      </fieldset>
      {where === 'project' && <Projects client={client} from={from} chosen={project?.id ?? null} onChoose={(next) => { setProject(next); setBranch(undefined); setReading(null); setName(null); setMissing(false) }} disabled={isBusy} />}
      {where === 'project' && project !== null && <BranchField key={`${project.id} ${round}`} client={client} projectId={project.id} from={from} chosen={branch ?? null} onChoose={chooseBranch} disabled={isBusy} />}
      {isMissing && <p role="alert" className="text-label-sm text-destructive" data-take-missing="">{t('studio.skills.ready.take.projectMissing')}</p>}
      {where === 'project' && projectId !== null && (
        <>
          {kept.error !== null && <Problem error={kept.error} reading={isLooking} onRetry={again} />}
          {there === null && kept.error === null && <Reading text={t('studio.skills.ready.take.reading')} />}
          {there && !there.mayChange && <Notice tone="info">{t('studio.skills.ready.take.notYours')}</Notice>}
        </>
      )}
      {older && (
        <p className="text-label-sm" data-take-has={older.version}>
          {t(where === 'project' ? 'studio.skills.ready.take.projectHas' : 'studio.skills.ready.take.libraryHas', { version: older.version })}
          {older.newer !== null && older.mayChange && <> <ShellLink href={studioNewerReadyPath(slug, skill.id, where === 'library' ? { in: 'library', textId: older.id } : { in: 'project', projectId: older.id, name: older.name })} className={LINK} data-take-difference="">{t('studio.skills.ready.take.renew', { version: older.newer })}</ShellLink></>}
        </p>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-language`} className={LABEL}>{t('studio.skills.ready.take.language')}</label>
        <select id={`${id}-language`} value={language} disabled={isBusy} aria-describedby={`${id}-language-hint`} onChange={({ target }) => setLanguage(target.value === 'de' ? 'de' : 'en')} className={`${FIELD} h-10 max-sm:h-11`} data-take-language="">
          {(['en', 'de'] as const).map((code) => <option key={code} value={code}>{t(LANGUAGE[code])}</option>)}
        </select>
        <p id={`${id}-language-hint`} className="text-label-sm text-secondary">{t('studio.skills.ready.languageHint')}</p>
      </div>
      {(where === 'library' || there !== null) && asksName && (
        <TextField
          id={`${id}-name`} label={t('studio.skills.takeIn.name')} hint={t(where === 'project' ? 'studio.skills.ready.take.nameTakenHere' : 'studio.skills.ready.take.nameTaken', { name: skill.id })} value={wanted} maxLength={64} dir="ltr" autoComplete="off" spellCheck={false} disabled={isBusy} className="min-w-0 font-mono"
          error={isBadName ? t(taken.includes(wanted) ? 'studio.skills.ready.take.nameNotFree' : 'studio.skills.ready.take.nameWrong') : null} onChange={({ target }) => setName(target.value)} data-take-name=""
        />
      )}
      {where === 'project' && there?.mayChange && <Readers readers={readers} reading={chosen} onChange={setReading} busy={isBusy} hasAlways hasFiles={one.files[language].length > 1} />}
      {where === 'project' && lacking.length > 0 && (
        <Notice tone="info">
          <ul role="list" className="flex min-w-0 flex-col gap-1" data-take-lacks={lacking.length}>{lacking.map((agent) => <li key={agent.id} className="wrap-anywhere" data-take-lacks-of={agent.id}><strong><bdi>{written(agent.title)}</bdi></strong>: {agent.lacks.join(' ')}</li>)}</ul>
          <p className="mt-1">{t('studio.skills.ready.lacks.about')}</p>
        </Notice>
      )}
      {where === 'project' && there !== null && skill.needs.sees && <p className="text-label-sm text-secondary" data-take-sees="">{t('studio.skills.ready.take.sees')}</p>}
      {where === 'library' && <UnitField client={client} value={unitId} onChange={setUnitId} disabled={isBusy} hint={t('studio.unit.place.text.skill')} />}
      <Refused error={error} problemOf={problemOf} />
    </SettingsDialog>
  )
}
