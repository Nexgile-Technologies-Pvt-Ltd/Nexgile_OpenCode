/**
 * "Let an agent ask" (docs/agents/questions.md): somebody chooses an agent and the tables that it may ask, and the project gets the read and the policy for it as
 * one new version. Without this page nobody but who knows the files could let an agent ask the tables of a database.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAsked } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { placesOf } from '../../changes/both'
import { LINK, SaidHere } from '../../changes/parts'
import { startsOn } from '../../edit/new-things'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { usePress } from '../../meanwhile'
import { useOnce } from '../../once'
import { askableIn, askedBy, letAsk } from '../../own-tables/asking'
import { Choices } from '../../own-tables/Choices'
import { useNameInTitle } from '../../project/title'
import { Refused } from '../../try/parts'
import { tryProblem } from '../../try/words'
import { INPUT, Labelled } from './form-parts'

export interface AskersPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  files: PackageFiles
  model: PackageModel
  /** The newest version: what is chosen becomes a new one after it. */
  version: number
  asked: StudioAsked | null
  /** A new conversation with this agent under "Try it". */
  tryHref(agent: string): string
  agentsHref: string
  /** The project has a new version, or somebody else was faster. */
  onReload(): Promise<void>
  onClose(): void
}

export function AskersPage({ client, params, files, model, version, asked, tryHref, agentsHref, onReload, onClose }: AskersPageProps) {
  const { t } = useTranslation()
  const id = useId()
  useNameInTitle(t('studio.map.questions.asking.title'))
  const agents = useMemo(() => Object.values(model.agents).sort((one, other) => one.title.localeCompare(other.title) || (one.id < other.id ? -1 : 1)), [model])
  const groups = useMemo(() => askableIn(model), [model])
  const all = useMemo(() => groups.flatMap(({ tables }) => tables), [groups])
  const [who, setWho] = useState<string | null>(null)
  const agent = agents.find((one) => one.id === who) ?? agents[0]
  const before = useMemo(() => (agent ? askedBy(model, agent).filter((table) => all.some((one) => one.id === table)) : []), [model, agent, all])
  /** What somebody has chosen for this agent. Null: what it asks today, and for one that asks nothing yet every table. */
  const [said, setSaid] = useState<ReadonlySet<string> | null>(null)
  const chosen = said ?? new Set(before.length > 0 ? before : all.map((one) => one.id))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<{ agent: string; title: string; tables: number } | null>(null)
  const once = useOnce()
  const press = usePress(tryProblem)
  const changed = () => { setError(null); setProblem(null); setDone(null) }

  const tables = all.filter((one) => chosen.has(one.id))
  const wanted = tables.map((one) => one.id).join(' ')
  const made = useMemo(() => (agent ? letAsk(t, { files, model }, agent, wanted.split(' '), startsOn(files)) : null), [t, files, model, agent, wanted])
  /** What changes: also a policy that is missing for tables that it has already. */
  const news = useMemo(() => (made?.ok ? [...made.files].filter(([path, bytes]) => files.get(path) !== bytes) : []), [made, files])
  const waiting = tables.filter((one) => (asked?.tables.find((table) => table.id === one.id)?.state ?? 'approved') !== 'approved').length
  const unseen = tables.filter(({ questions }) => questions!.rows.length === 0)

  const save = async () => {
    if (!agent || !made || busy) return
    changed()
    if (!made.ok) return setProblem('tooMany' in made ? t('studio.map.questions.asking.tooMany', { max: formatNumber(made.tooMany) }) : made.problem.message)
    const words = new TextDecoder()
    const body = { base: version, message: startOf(t('studio.map.questions.asking.message', { agent: agent.title }), 200), files: news.map(([path, bytes]) => ({ path, content: words.decode(bytes) })), deleted: [] }
    const now = press()
    setBusy(true)
    try {
      await once(body, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
      await onReload().catch(() => undefined)
      setSaid(null)
      setDone({ agent: agent.id, title: written(agent.title), tables: tables.length })
    } catch (caught) {
      if (placesOf(caught)) {
        await onReload().catch(() => undefined)
        setProblem(t('studio.map.questions.asking.meanwhile'))
        return
      }
      setError(caught)
      now.failed(caught)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={id} className="min-w-0 p-4" data-let-ask={agent?.id ?? ''}>
      <form onSubmit={(event) => { event.preventDefault(); void save() }} className={CARD}>
        <h2 id={id} className={SECTION_TITLE}>{t('studio.map.questions.asking.title')}</h2>
        <p>{t('studio.map.questions.asking.about')}</p>
        {!agent && <Notice tone="info"><span data-no-agents="">{t('studio.map.questions.asking.noAgents')} <ShellLink href={agentsHref} className={LINK}>{t('studio.map.questions.asking.toAgents')}</ShellLink></span></Notice>}
        {agent && (
          <>
            <Labelled label={t('studio.map.questions.asking.agent')}>
              {(ids) => (
                <select {...ids} value={agent.id} disabled={busy} onChange={({ target }) => { changed(); setSaid(null); setWho(target.value) }} className={INPUT} data-asking-agent="">
                  {agents.map((one) => <option key={one.id} value={one.id}>{written(one.title)}</option>)}
                </select>
              )}
            </Labelled>
            {groups.map(({ connection, title, tables: ofThis }) => (
              <Choices
                key={connection} id={`${id}-${connection}`} name={connection ?? ''} title={t('studio.map.questions.asking.tables', { connection: written(title) })} about={null} disabled={busy}
                items={ofThis.map((one) => ({ id: one.id, words: written(one.title), note: written(one.table!) }))} chosen={chosen} nobody={t('studio.map.questions.asking.nobody')}
                onChange={(next) => { changed(); setSaid(next) }}
              />
            ))}
            {unseen.length > 0 && <Notice tone="info"><span data-nobody-sees={unseen.length}>{t('studio.map.questions.asking.unseen', { count: unseen.length, tables: unseen.map((one) => `"${written(one.title)}"`).join(', ') })}</span></Notice>}
            {waiting > 0 && <p className="text-label-sm text-secondary" data-asking-waits={waiting}>{t('studio.map.questions.asking.waits', { count: waiting, number: formatNumber(waiting) })}</p>}
            <div role="alert">{problem !== null && <Notice><span dir="auto" className="wrap-anywhere" data-not-asking="">{problem}</span></Notice>}</div>
            <Refused error={error} />
            <SaidHere isResult>
              {done && (
                <p className="text-label font-medium" data-asks={done.tables}>
                  {done.tables === 0 ? t('studio.map.questions.asking.stopped', { agent: done.title }) : t('studio.map.questions.asking.done', { count: done.tables, number: formatNumber(done.tables), agent: done.title })}
                  {done.tables > 0 && <>{' '}<ShellLink href={tryHref(done.agent)} className={LINK} data-ask-now="">{t('studio.map.questions.asking.try')}</ShellLink></>}
                </p>
              )}
            </SaidHere>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <PrimaryButton type="submit" disabled={busy || (made?.ok === true && news.length === 0)} data-save-asking="">{t(busy ? 'studio.map.questions.asking.saving' : 'studio.map.questions.asking.save')}</PrimaryButton>
              <SecondaryButton disabled={busy} onClick={onClose}>{t(done ? 'common.close' : 'common.cancel')}</SecondaryButton>
            </div>
          </>
        )}
      </form>
    </section>
  )
}
