/**
 * The judges of a project (QUA-1, docs/agents/judges.md): the library of the organisation and what this project has of it, and beside the
 * list the judge that is open. It is a page of the step Tests and stands behind the switch `studio.gaps.qua`.
 */
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { Finding } from '@nexgile/agent-spec/check'
import { startOf } from '@nexgile/agent-spec/cut'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { READY } from '@nexgile/agent-spec/judges'
import { written } from '@nexgile/agent-spec/signs'
import type { JudgeSeverity } from '@nexgile/agent-spec/schema'
import { memberAllows, STUDIO_PROJECT_LIMITS, type StudioJudge, type StudioJudgesTake, type StudioJudgeTake, type StudioProjectJudges } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { reasonOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, wayFromHere, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useGap } from '../gaps'
import { CARD } from '../layout'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { useStep } from '../release/parts'
import { useSeen } from '../seen'
import type { TestsPlace } from '../tests/place'
import { useKeptFresh } from '../tests/use-kept'
import { cleaned, type Draft } from './fields'
import { Fit } from './Fit'
import { HowBad } from './HowBad'
import { JudgeList, type JudgePlace } from './JudgeList'
import { JudgePanel, NewJudge, OwnJudge } from './JudgePanel'
import { JudgingWords } from './JudgingCost'
import { Card, CardLevel, Refused } from './parts'
import { hasUnsavedProgram, ProgramPage } from './ProgramPage'
import { programIn } from './program-draft'
import { judgesProblem } from './words'
import { Trend } from '../trend/Trend'

interface JudgesPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  place: TestsPlace
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  /** What the person asked for is on the page, with its heading. */
  onShown(): void
  heading: RefObject<HTMLHeadingElement>
  project: Pick<ProjectViewProps['project'], 'id' | 'unit'>
  files: PackageFiles
  /** What the files of the project say. */
  model: PackageModel
  /** What the check found in them. */
  findings: readonly Finding[]
  /** Another one is a reason to ask again. */
  version: number
  mayEdit: boolean
  onReload(): Promise<void>
}

type Take = Omit<StudioJudgeTake, 'base' | 'message'>

export function JudgesPage({ client, params, place, hrefOf, onMove, onShown, heading, project, files, model, findings, version, mayEdit, onReload }: JudgesPageProps) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, name: orgName, slug } = org
  const { projectId } = params
  const askLibrary = useCallback((signal: AbortSignal) => client.call('studio.judges.list', { params: { orgId } }, { signal }), [client, orgId])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version of the project has other files
  const askProject = useCallback((signal: AbortSignal) => client.call('studio.judges.ofProject', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId, version])
  const library = useKeptFresh(askLibrary)
  const ofProject = useKeptFresh(askProject)
  const [said, setSaid] = useState<string | null>(null)
  const [copy, setCopy] = useState<{ draft: Draft; turn: number }>({ draft: { title: '' }, turn: 0 })
  /** What the project would lose, which the person has to say yes to. */
  const [asked, setAsked] = useState<{ take: Take; title: string; reason: string } | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, judgesProblem)
  const severity = useStep(undefined, judgesProblem)
  const hrefOfJudge = useCallback((to: JudgePlace) => hrefOf({ page: 'judges', isProject: place.isProject, judge: 'judge' in to ? to.judge : null, file: 'file' in to ? to.file : null }), [hrefOf, place.isProject])
  const roles = useMemo(() => Object.keys(model.models?.models ?? {}).sort(), [model])
  const judges = library.value?.judges
  const has = ofProject.value?.judges
  const isReady = judges !== undefined && has !== undefined
  const titleOf = (name: string) => written(has?.find((one) => one.name === name)?.title ?? judges?.find((one) => one.name === name)?.title ?? name)

  const send = async (take: Take, title: string) => {
    const words = startOf(t(take.version !== undefined ? 'studio.judges.message.version' : take.on ? 'studio.judges.message.on' : 'studio.judges.message.off', { title, version: take.version ?? 0 }), STUDIO_PROJECT_LIMITS.message)
    const body: StudioJudgeTake = { ...take, base: ofProject.value!.version, message: words }
    await once(body, (idempotencyKey) => client.call('studio.judges.use', { params: { orgId, projectId }, body }, { idempotencyKey }))
    setSaid(t(take.version !== undefined ? 'studio.judges.did.version' : take.on ? 'studio.judges.did.on' : 'studio.judges.did.off', { title, version: take.version ?? 0 }))
    await onReload()
    ofProject.again()
    library.again()
  }
  const use = (take: Take, title = titleOf(take.name)) => {
    setSaid(null)
    return run(take.name, async () => {
      try {
        await send(take, title)
      } catch (caught) {
        const reason = reasonOf(caught)
        // a question, and no mistake
        if (reason === 'name_taken' || reason === 'changed_here') return setAsked({ take, title, reason })
        if (reason === 'newer_version' || reason === 'newer_judge') {
          await onReload()
          ofProject.again()
          library.again()
        }
        throw caught
      }
    })
  }
  const changed = async (words: string) => {
    setSaid(words)
    await onReload()
    ofProject.again()
    library.again()
  }
  /** Somebody else was faster: the page shows what is true now, beside why this was refused. */
  const isOutdated = async (caught: unknown) => {
    if (reasonOf(caught) !== 'newer_version') return
    await onReload()
    ofProject.again()
  }
  const takeAll = (wanted: string[]) => {
    setSaid(null)
    const number = formatNumber(wanted.length)
    return run('fit', async () => {
      const body: StudioJudgesTake = { judges: wanted as StudioJudgesTake['judges'], base: ofProject.value!.version, message: t('studio.judges.message.fit', { count: wanted.length, number }) }
      try {
        await once(body, (idempotencyKey) => client.call('studio.judges.takeAll', { params: { orgId, projectId }, body }, { idempotencyKey }))
      } catch (caught) {
        await isOutdated(caught)
        throw caught
      }
      await changed(t('studio.judges.did.fit', { count: wanted.length, number }))
    })
  }
  // the form holds what the person saw when they opened it: somebody else may save another order of the same judges meanwhile
  const [seen, orTold] = useSeen(ofProject.value ?? undefined, (one) => JSON.stringify(one?.judges.map(({ name, severity }) => [name, severity.own])), place.isSeverity === true)
  const saveSeverity = async (changes: ReadonlyArray<{ name: string; severity: JudgeSeverity }>): Promise<boolean> => {
    setSaid(null)
    let isSaved = false
    await severity.run('severity', async () => {
      try {
        const body = { base: seen!.version, judges: [...changes], message: t('studio.judges.message.severity') }
        await orTold(once(['severity', changes], (idempotencyKey, asFirst) => client.call('studio.judges.setSeverity', { params: { orgId, projectId }, body: asFirst }, { idempotencyKey }), body))
      } catch (caught) {
        await isOutdated(caught)
        throw caught
      }
      isSaved = true
      await changed(t('studio.judges.did.severity', { count: changes.length, number: formatNumber(changes.length) }))
    })
    return isSaved
  }
  const keepInLibrary = (name: string, draft: Draft) => run(name, async () => {
    const go = wayFromHere()
    const body = { file: cleaned(draft) as unknown as Record<string, unknown>, name, note: t('studio.judges.own.note') }
    const made = await once(body, (idempotencyKey) => client.call('studio.judges.create', { params: { orgId }, body }, { idempotencyKey }))
    // the file says from now on that it is version 1 of the library. Its tests and what they judge stay
    const isOn = has!.find((one) => one.name === name)!.isOn
    await send({ name, on: isOn, version: 1, replace: true }, written(made.judge.title))
    setSaid(t('studio.judges.did.kept', { title: written(made.judge.title) }))
    go(hrefOf({ page: 'judges', isProject: place.isProject, judge: made.judge.id }), { replace: true })
  })

  const open = place.judge ?? place.file
  const agents = Object.keys(model.agents).length
  const libraryTitles = useMemo(() => new Map(judges?.map((one) => [one.id as string, written(one.title)])), [judges])
  const isBusy = busy !== null || severity.busy !== null
  const own = place.file === null ? undefined : has?.find((one) => one.name === place.file)
  const isNew = place.judge === 'new' || place.judge === 'program'
  const hasPrograms = useGap('sbx', orgId)
  /** The page of a judge that is a program has the whole width: undefined while another one is open, and null for a new one. */
  const program = !hasPrograms ? undefined : place.judge === 'code' ? null
    : place.file !== null && (programIn(files, model, place.file) !== null || hasUnsavedProgram(projectId, place.file)) ? place.file : undefined
  const taken = useMemo(() => new Set([...Object.keys(model.judges), ...(has ?? []).map((one) => one.name), ...(judges ?? []).map((one) => one.name), ...READY.map((one) => one.id)]), [model, has, judges])
  const goOn = useCallback((to: JudgePlace) => leadOn(hrefOfJudge(to), { replace: true }), [hrefOfJudge, leadOn])
  useEffect(() => {
    if (isReady) onShown()
  }, [isReady, open, onShown])
  return (
    <CardLevel.Provider value={2}>
      <SaidHere isResult>{said && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-judges-said="">{said}</p>}</SaidHere>
      <Refused error={error} />
      {library.error !== null && <Problem error={library.error} onRetry={library.again} />}
      {library.error === null && ofProject.error !== null && <Problem error={ofProject.error} onRetry={ofProject.again} />}
      {!isReady && library.error === null && ofProject.error === null && <div className={CARD}><LoadingRows label={t('studio.judges.reading')} /></div>}
      {isReady && program !== undefined && (program === null && !mayEdit ? <p>{t('studio.errors.notAllowed')}</p> : (
        <ProgramPage
          key={program ?? 'new'} {...{ client, org, project, version, files, model, findings, mayEdit, heading, taken, onMove, onReload }} name={program} own={own} library={judges} backHref={hrefOf({ page: 'judges', isProject: place.isProject })}
          hrefOfJudge={(judge) => hrefOfJudge({ judge })} hrefOfTry={(tryId) => studioProjectPath(slug, projectId, 'try', { open: tryId })}
          onSaved={(name, title, isMade) => {
            setSaid(t(isMade ? 'studio.judges.did.programMade' : 'studio.judges.did.programSaved', { title }))
            ofProject.again()
            if (isMade) goOn({ file: name })
          }}
          onProposed={async ({ judge, waits }: StudioJudge) => changed(t('studio.judges.did.proposed', { title: written(judge.title), version: waits?.version ?? judge.version }))}
        />
      ))}
      {isReady && program === undefined && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]" data-judges-ready="">
          {/* On a small screen a judge that is open has the page to itself, with the way back above it */}
          <div className={`min-w-0 flex-col gap-4 ${open === null ? 'flex' : 'hidden lg:flex'}`}>
            <JudgeList
              heading={open === null ? heading : undefined}
              orgName={orgName} library={judges} ofProject={has} proposal={ofProject.value!.proposal} files={model.judges} isProject={place.isProject} open={open} mayEdit={mayEdit} busy={busy} onMove={onMove} hrefOf={hrefOfJudge} hasPrograms={hasPrograms}
              onTab={(isProject) => navigateShell(hrefOf({ page: 'judges', isProject }), { replace: true })} onSwitch={(name, on) => void use({ name, on })}
            />
            <Judging judging={ofProject.value!.judging} />
            <Trend {...{ client, params, place, hrefOf, onMove, version }} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {open !== null && <p className="lg:hidden"><ShellLink href={hrefOf({ page: 'judges', isProject: place.isProject })} onClick={onMove} className={`${LINK} inline-flex items-center gap-1.5 rounded-lg py-1`} data-all-judges=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.judges.all')}</ShellLink></p>}
            {open === null && <div className={`${CARD} max-lg:hidden`}><p className="text-secondary">{t('studio.judges.choose')}</p></div>}
            {isNew && (mayEdit
              ? (
                <NewJudge
                  key={`${place.judge} ${copy.turn}`} client={client} params={params} orgSlug={slug} mayEdit roles={roles} heading={heading} start={place.judge === 'program' ? 'program' : 'model'} onCode={hasPrograms ? () => { onMove(); navigateShell(hrefOfJudge({ judge: 'code' })) } : null} from={copy.turn > 0 && place.judge === 'new' ? copy.draft : null}
                  onMade={async ({ judge }, isWanted, go) => {
                    library.again()
                    onMove()
                    go(hrefOf({ page: 'judges', judge: judge.id }), { replace: true })
                    if (isWanted) await use({ name: judge.name, on: true }, written(judge.title))
                    else setSaid(t('studio.judges.did.made', { title: written(judge.title) }))
                  }}
                />
              )
              : <p>{t('studio.errors.notAllowed')}</p>)}
            {place.judge !== null && !isNew && (
              <JudgePanel
                key={place.judge} client={client} params={params} version={version} orgSlug={slug} mayEdit={mayEdit} roles={roles} heading={heading} id={place.judge} has={has.filter(({ of }) => of?.id === place.judge)}
                fits={ofProject.value!.proposal.find(({ ready }) => ready === place.judge)} mayRule={memberAllows(org, 'studio.runtime.manage')}
                onSay={setSaid} onChanged={() => { library.again(); ofProject.again() }} isTaking={busy !== null} hrefOfProgram={(file) => hrefOfJudge({ file })}
                onTake={(name, newest) => void use({ name, on: has.find((one) => one.name === name)?.isOn ?? true, version: newest })}
                onDeleted={(title, go) => {
                  library.again()
                  ofProject.again()
                  setSaid(t('studio.judges.did.deleted', { title }))
                  go(hrefOf({ page: 'judges', isProject: place.isProject }), { replace: true })
                }}
                onCopy={(draft) => {
                  setCopy((last) => ({ draft, turn: last.turn + 1 }))
                  onMove()
                  navigateShell(hrefOf({ page: 'judges', judge: 'new' }))
                }}
              />
            )}
            {place.file !== null && (own
              ? <OwnJudge key={own.name} judge={own} file={Object.hasOwn(model.judges, own.name) ? model.judges[own.name]! : null} orgSlug={slug} projectId={projectId} mayEdit={mayEdit} heading={heading} isBusy={busy !== null} onKeep={(name, draft) => void keepInLibrary(name, draft)} />
              : <Card name="gone" title={t('studio.judges.one')} heading={heading}><p>{t('studio.judges.own.gone')}</p></Card>)}
            <div className={`min-w-0 flex-col gap-4 ${open === null ? 'flex' : 'hidden lg:flex'}`}>
              <Fit value={ofProject.value!} agents={agents} titles={libraryTitles} hrefOf={(judge) => hrefOfJudge({ judge })} onMove={onMove} mayEdit={mayEdit} isBusy={isBusy} isTaking={busy === 'fit'} onTake={(wanted) => void takeAll(wanted)} />
              <HowBad
                value={ofProject.value!} agents={agents}
                change={mayEdit ? { isOpen: place.isSeverity, onOpen: (isSeverity) => navigateShell(hrefOf({ page: 'judges', isProject: place.isProject, judge: place.judge, file: place.file, isSeverity }), { replace: true }), onSave: saveSeverity, isBusy, error: severity.error } : null}
              />
            </div>
          </div>
        </div>
      )}
      {asked && (
        <ConfirmDialog
          name="replace-judge" title={t(asked.reason === 'name_taken' ? 'studio.judges.replace.titleTaken' : 'studio.judges.replace.titleChanged', { title: asked.title })}
          description={<p>{t(asked.reason === 'name_taken' ? 'studio.judges.replace.taken' : 'studio.judges.replace.changed', { file: `judges/${asked.take.name}.yaml` })}</p>}
          confirmLabel={t('studio.judges.replace.yes')} busyLabel={t('studio.judges.saving')} onClose={() => setAsked(null)}
          describe={(caught) => { const { key, values } = judgesProblem(t, caught); return { key, values } }}
          onConfirm={async () => {
            await send({ ...asked.take, replace: true }, asked.title)
            setAsked(null)
          }}
        />
      )}
    </CardLevel.Provider>
  )
}

/** What judging costs when all tests run once, before anybody starts them. */
function Judging({ judging }: Pick<StudioProjectJudges, 'judging'>) {
  const { t } = useTranslation()
  if (!judging || judging.answers === 0) return null
  return <div className={CARD} data-judging={judging.answers}><JudgingWords judging={judging} /></div>
}
