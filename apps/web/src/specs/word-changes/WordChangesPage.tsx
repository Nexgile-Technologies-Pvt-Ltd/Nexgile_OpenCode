/**
 * OLD-6: **Change the words and run again**, `/o/:orgSlug/specs/:projectKey/old-system/words` (docs/specs/terms.md, "Change a word everywhere"):
 * one word instead of another in all rules of the project, or the rules written again. `?change=` names one of the project's changes. Without
 * it the page begins with the one that is under way, or with the form, and stays there: neither the end of that change nor somebody
 * else's new one takes the page away from under its reader.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import type { SpecProjectDetail, WordChange } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useShellSearch, useWayFromHere } from '../../shell/router'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { agentShortcutLabel, toggleAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { PageBar } from '../components/PageBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_WRAP, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { oldSystemPath, wordChangesPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { ChangeView } from './ChangeView'
import { changeSearch, emptyForm, isUnderWay, readChangeQuery, STATE_KEYS, titleWords, type WordsForm as Form } from './model'
import { useWordChanges } from './useWordChanges'
import { WordsForm } from './WordsForm'

/** The changes of before: whoever looks for a word that is another one since finds here when and by whom. */
export function EarlierChanges({ changes, open, hrefOf }: { changes: readonly WordChange[]; open: string | null; hrefOf(id: string): string }) {
  const { t, i18n } = useTranslation()
  const { dateTime } = useVersionTimes()
  const locale = i18n.language || 'en'
  const others = changes.filter((c) => c.id !== open)
  if (others.length === 0) return null
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} aria-labelledby="words-earlier" data-words-earlier={others.length}>
      <h2 id="words-earlier" className="text-label-lg font-semibold">{t('specs.wordChanges.earlier.title')}</h2>
      <ul className="flex min-w-0 flex-col divide-y divide-border text-label-sm">
        {others.map((c) => (
          <li key={c.id} className="flex min-w-0 flex-col gap-0.5 py-2 first:pt-0 last:pb-0" data-words-one={c.id}>
            <ShellLink href={hrefOf(c.id)} className={SPECS_LINK_WRAP}>{titleWords(c, t, locale)}</ShellLink>
            <span className="text-foreground/70 wrap-anywhere">
              {t(STATE_KEYS[c.state])} · {t('specs.wordChanges.count.rules', { count: c.rules.all, number: formatNumber(c.rules.all, { locale }) })} · {c.createdBy ? t('specs.wordChanges.earlier.by', { name: c.createdBy.name, when: dateTime(c.createdAt) }) : dateTime(c.createdAt)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function WordChangesHome({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const who = useWhoCan()
  const heading = usePageHeadingFocus()
  const drawer = useAgentDrawer()
  const search = useShellSearch()
  const asked = readChangeQuery(search)
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const { view, problem, seq, readAgain, show } = useWordChanges(client, params)
  const [form, setForm] = useState<Form>(emptyForm)
  const path = wordChangesPath(org.slug, project.key)
  const hrefOf = (id: string | 'new' | null) => `${path}${changeSearch(id, search)}`
  const go = useCallback((id: string | 'new' | null, replace = false) => leadOn(`${path}${changeSearch(id, window.location.search)}`, { replace }), [path, leadOn])
  const at = useMemo(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  const changes = view?.changes ?? []
  const underWay = changes.find(isUnderWay) ?? null
  const change = asked === 'new' ? null : asked ? (changes.find((c) => c.id === asked) ?? null) : underWay
  const isMissing = view !== null && asked !== null && asked !== 'new' && !change
  const mayChange = view?.mayChange ?? false
  const first = view && asked === null ? (underWay?.id ?? (mayChange ? 'new' : null)) : null
  useEffect(() => {
    if (first !== null) go(first, true)
  }, [first, go])
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="recovery"
      title={t('specs.wordChanges.title')}
      bar={
        <PageBar
          title={t('specs.wordChanges.title')}
          headingRef={heading}
          state={change && { label: t(STATE_KEYS[change.state]), tone: change.state === 'done' ? 'good' : change.pause !== null || change.state === 'ready' ? 'wait' : 'neutral' }}
          actions={[drawer.project !== null && { id: 'agent', label: t('specs.agent.drawer.button'), icon: Bot, shortcut: agentShortcutLabel(isMac), expanded: drawer.open, controls: AGENT_DRAWER_ID, data: { 'data-agent-drawer-toggle': '' }, onSelect: (from) => toggleAgentDrawer({ from }) }]}
        />
      }
    >
      <p className="text-label-sm"><ShellLink href={oldSystemPath(org.slug, project.key)} className={SPECS_LINK} data-words-to-system="">{t('specs.oldSystem.title')}</ShellLink></p>
      {!view && !problem && <SkeletonRows rows={6} label={t('specs.wordChanges.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {view && (
        <div className="flex min-w-0 flex-col gap-4" data-words-page={change ? 'change' : isMissing ? 'gone' : 'form'}>
          {!view.enabled && <p className="text-label" data-words-off="">{t('specs.wordChanges.error.off')}</p>}
          {isMissing ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-label">{t('specs.wordChanges.error.gone')}</p>
              <SecondaryButton onClick={() => go(null, true)}>{t('specs.wordChanges.toFirst')}</SecondaryButton>
            </div>
          ) : change ? (
            <ChangeView key={change.id} {...{ client, params, change, at, seq }} onChange={show} onStale={readAgain} onNew={mayChange && !isUnderWay(change) && !underWay ? () => go('new') : null} />
          ) : mayChange ? (
            <WordsForm
              {...{ client, params, seq, form }}
              onForm={setForm}
              otherId={underWay?.id ?? null}
              onOther={(id) => go(id)}
              onMade={(made) => {
                setForm(emptyForm())
                show(made)
                go(made.id)
              }}
              onStale={readAgain}
            />
          ) : (
            view.enabled && <p className="max-w-3xl text-label" data-words-reader="">{who(changes.length > 0 ? 'specs.wordChanges.reader.some' : 'specs.wordChanges.reader.none')}</p>
          )}
          <EarlierChanges changes={changes} open={change?.id ?? null} hrefOf={hrefOf} />
        </div>
      )}
    </ProjectFrame>
  )
}

export default function WordChangesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <WordChangesHome key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
