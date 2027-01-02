/**
 * "Topics and sense" in the step "Rules" of a project (GRD-5, docs/agents/only-these-topics.md#in-studio): what its agents speak about, texts without sense, and a
 * talk to try both. What somebody changes counts in the talk at once, and in the project when it is saved.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { formatList } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { placesOf } from '../../changes/both'
import { LINK, SaidHere } from '../../changes/parts'
import { OnlyTopicsCard, SenseCard } from '../../content-rules/FitRules'
import { fitRulesOf, rulesOf } from '../../content-rules/rules'
import type { StudioClient } from '../../home-store'
import { useKeptBar } from '../../kept-bar'
import { usePress } from '../../meanwhile'
import { useOnce } from '../../once'
import { studioContentRulesPath, studioProjectPath } from '../../paths'
import type { ProjectViewProps } from '../../project/views'
import { useNameInTitle } from '../../project/title'
import { useKept } from '../../tests/use-kept'
import { Refused } from '../../try/parts'
import { tryProblem } from '../../try/words'
import { ownRulesOf, unsavedOf, useOwnRules, withOwnRules } from './own-rules'
import { TalkToTry } from './TalkToTry'

export interface ContentPageProps extends Pick<ProjectViewProps, 'project' | 'version' | 'files' | 'read' | 'mayEdit' | 'onReload'> {
  client: StudioClient
  org: { orgId: string; slug: string }
  /** The way to the other lists of this step. */
  children: ReactNode
}

export function ContentPage({ client, org, project, version, files, read, mayEdit, onReload, children }: ContentPageProps) {
  const { t } = useTranslation()
  useNameInTitle(t('studio.map.questions.views.content'))
  const { model } = read.package
  const saved = useMemo(() => ownRulesOf(model), [model])
  const place = `fit.${project.id}`
  const { rules, isChanged, isMoved, change, takeBack } = useOwnRules(place, saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [isDone, setDone] = useState(false)
  /** Somebody else saved a version while the person wrote theirs. */
  const [isLate, setLate] = useState(false)
  const once = useOnce()
  const press = usePress(tryProblem)
  const barRef = useKeptBar()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const unsaved = useMemo(() => (isChanged ? unsavedOf(rules) : null), [isChanged, rules])
  const choose: typeof change = (next) => { setError(null); setProblem(null); setDone(false); setLate(false); change(next) }

  // a text has to fit the topics of the organisation as well
  const readOrg = useCallback((signal: AbortSignal) => client.call('studio.contentRules.page', { params: { orgId: org.orgId } }, { signal }), [client, org.orgId])
  const { value: ofOrg } = useKept(readOrg)
  const above = ofOrg?.newest ? fitRulesOf(rulesOf(ofOrg.newest)) : null

  const save = async () => {
    if (busy || !isChanged) return
    setError(null)
    setProblem(null)
    setLate(false)
    const made = withOwnRules(files, model, rules)
    if (!made.ok) return setProblem(made.problem.message)
    const text = new TextDecoder()
    const changed = [...made.files].filter(([path, bytes]) => files.get(path) !== bytes)
    const body = { base: version, message: t('studio.map.content.message').slice(0, 200), files: changed.map(([path, bytes]) => ({ path, content: text.decode(bytes) })), deleted: [] }
    const now = press()
    setBusy(true)
    try {
      await once(body, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
      // `isChanged` is only over when the page has read the new version
      await onReload().then(takeBack, () => undefined)
      setDone(true)
    } catch (caught) {
      // somebody else was faster: the page shows theirs and what the person has chosen, and they decide
      if (placesOf(caught)) {
        await onReload().catch(() => undefined)
        return setLate(true)
      }
      setError(caught)
      now.failed(caught)
    } finally {
      setBusy(false)
    }
  }

  const isBroken = model.manifest === undefined
  const edit = mayEdit && !isBroken ? { place, isLocal: true, choose, save: async (next: Parameters<typeof change>[0]) => choose(next) } : null
  return (
    <div className="flex min-w-0 flex-1 flex-col" data-content-of={project.id}>
      {children}
      <div className="flex min-w-0 flex-col gap-4 p-3 sm:p-4">
        {isBroken && <Notice><span data-content-broken="">{t('studio.map.content.broken')} <ShellLink href={studioProjectPath(org.slug, project.id, 'code')} className={LINK}>{t('studio.map.content.toCode')}</ShellLink></span></Notice>}
        {(above?.onlyTopics || above?.sense) && (
          <p className="text-label-sm text-secondary wrap-anywhere" data-content-above="">
            {above.onlyTopics && `${t('studio.map.content.above.topics', { topics: formatList(above.onlyTopics.topics.map(({ name }) => written(name))) })} `}
            {above.sense && `${t('studio.map.content.above.sense')} `}
            <ShellLink href={studioContentRulesPath(org.slug)} className={LINK}>{t('studio.map.content.above.open')}</ShellLink>
          </p>
        )}
        {isMoved && (
          <Notice tone="info">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" data-content-moved="">
              <p className="min-w-0 flex-1 basis-72">{t('studio.map.content.moved')}</p>
              <SecondaryButton onClick={takeBack} className="h-8 text-label-sm max-md:h-11" data-content-theirs="">{t('studio.map.content.theirs')}</SecondaryButton>
            </div>
          </Notice>
        )}
        <div className="flex min-w-0 flex-col gap-2 empty:hidden" role="alert">
          {problem !== null && <Notice><span dir="auto" className="wrap-anywhere">{problem}</span></Notice>}
          {isLate && isChanged && !isMoved && <Notice tone="info"><span data-content-late="">{t('studio.map.content.late')}</span></Notice>}
          <Refused error={error} />
        </div>
        <SaidHere isResult>{isDone && !isChanged && <p className="text-label-sm font-medium" data-content-saved="">{t('studio.map.content.saved')}</p>}</SaidHere>
        {isChanged && edit && (
          <div ref={barRef} data-kept-bar="top" className="kept-bar sticky top-0 z-10 flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-border bg-raised px-4 py-2.5 shadow-lift-1" data-content-unsaved="">
            <p className="min-w-0 flex-1 basis-60 text-label-sm">{t('studio.map.content.unsaved')}</p>
            <SecondaryButton onClick={() => { takeBack(); setError(null); setProblem(null) }} disabled={busy} data-content-back="">{t('studio.map.content.takeBack')}</SecondaryButton>
            <PrimaryButton onClick={() => void save()} disabled={busy} data-content-save="">{t(busy ? 'studio.map.content.saving' : 'studio.map.content.save')}</PrimaryButton>
          </div>
        )}
        <div className="grid min-w-0 items-start gap-4 min-[50rem]:grid-cols-2 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.05fr)]">
          <OnlyTopicsCard rules={rules} edit={edit} />
          <SenseCard rules={rules} edit={edit} />
          <TalkToTry client={client} org={org} projectId={project.id} unsaved={unsaved} />
        </div>
      </div>
    </div>
  )
}
