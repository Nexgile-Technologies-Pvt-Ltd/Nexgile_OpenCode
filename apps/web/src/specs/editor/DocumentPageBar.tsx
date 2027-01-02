/**
 * The bar of a document (PGE-2): its name, where it stands, one fact, the people in it, **Connections**, **Share**, and
 * three dots with everything else. The two buttons are the registered actions with the place `bar`. The menu holds those
 * with the places `menu` and `slash`, and what the components of the page gave (`document-menu.ts`). Of a one-page summary
 * the state, the fact and the first buttons are its own (`useOwnBar`), and the others go into the menu.
 *
 * What a press has to say stands right under the bar and moves nothing: that it still runs, what it answered, why it failed.
 */
import { useContext, useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, X } from 'lucide-react'
import { isMac } from '@/lib/platform'
import { flagsStore } from '../../shell/flags'
import { useAgentWritesHere } from '../agent/chat/AgentWorks'
import { showDepth } from '../depth/depth-view'
import { useCasesCome, usePageCases } from '../depth/use-page-cases'
import { depthMarks } from '../depth/words'
import { PageBar, type PageBarAction, type PageBarProps } from '../components/PageBar'
import { alsoCalled } from './also-called'
import { useActionRuns } from './action-runs'
import { DocumentMenuContext, menuGroups, useBarChipOfPage, useDocumentMenuEntries, useOwnBarOfPage, type DocumentMenuEntry } from './document-menu'
import { actionsAt, useSpecDocumentActions, type SpecDocumentAction, type SpecDocumentContext } from './registries'
import { reportEditorProblem } from './report'

export type DocumentBar = Pick<PageBarProps, 'title' | 'state' | 'fact' | 'actions' | 'menuOpen'>

/** How long an answer that is no failure stands there. */
const SAID_MS = 5_000
const report = (error: unknown, id: string) => reportEditorProblem(error, 'action', id)

/** An action's `visible` may read the organisation's switches: what is shown follows an answer that changes one. */
export function useFlagsVersion(): number {
  return useSyncExternalStore(flagsStore.subscribe, flagsStore.snapshot, flagsStore.snapshot)
}

/** `ctx`: the document on the screen, or null on a page of the spec that is none (Impact, Build). */
export function DocumentPageBar({ bar, ctx = null, people }: { bar: DocumentBar; ctx?: SpecDocumentContext | null; people?: PageBarProps['people'] }) {
  const { t } = useTranslation()
  useFlagsVersion()
  const registered = useSpecDocumentActions()
  const given = useDocumentMenuEntries()
  const own = useOwnBarOfPage()
  // TIM-1: while the agent writes in this document that is its state
  const writes = useAgentWritesHere(ctx)
  const chip = useBarChipOfPage()
  // DPH-6: how much the page says, and what is open on it
  const cases = usePageCases()
  const areCasesToCome = useCasesCome()
  const marks = cases && ctx ? depthMarks(cases.depth, cases.listed, t, (view) => showDepth(ctx.documentId, view)) : []
  const { running, said, clear, say, run } = useActionRuns()
  const menu = useContext(DocumentMenuContext)
  useEffect(() => {
    if (menu) Object.assign(menu, { say, run })
  })
  useEffect(() => {
    if (!said || said.isFailure) return
    const timer = setTimeout(clear, SAID_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `clear` is another one with every render
  }, [said])

  const press = (action: SpecDocumentAction, key = action.labelKey) => {
    const label = t(key)
    return {
      id: action.id,
      label,
      icon: action.icon,
      shortcut: action.keys?.(isMac),
      busy: running.has(action.id),
      onSelect: () => void run(action.id, label, () => ctx && action.run(ctx)),
      data: { 'data-document-action': action.id },
    }
  }
  const at = (place: 'bar' | 'menu' | 'slash') => (ctx ? actionsAt(registered, place, ctx, report) : [])
  /** Of an entry or a button of the page: once at a time, and what it answers is said. */
  const once = <E extends { id: string; label: string; busy?: boolean; onSelect(from: HTMLElement | null): void }>(one: E): E => ({ ...one, busy: one.busy || running.has(one.id), onSelect: (from: HTMLElement | null) => void run(one.id, one.label, () => one.onSelect(from)) })
  // what the page itself has there (Connections) comes first
  const usual = [...(bar.actions ?? []), ...at('bar').sort((a, b) => (a.order ?? 100) - (b.order ?? 100)).map((action) => press(action))].filter((one): one is PageBarAction => Boolean(one))
  const [ahead, others] = [usual.filter((one) => one.id === own?.ahead), usual.filter((one) => one.id !== own?.ahead)]
  const mine = own?.buttons.map((button) => once(button)) ?? []
  const yielding = ahead.length > 0 ? mine.filter((one) => one.id === own?.yields) : []
  const buttons = [...ahead, ...mine.filter((one) => !yielding.includes(one)), ...yielding, ...others]
  const entries: DocumentMenuEntry[] = [
    // the bar has room for two
    ...buttons.slice(2).map((button): DocumentMenuEntry => ({ ...button, group: 'see' })),
    ...given.map((entry): DocumentMenuEntry => (entry.href !== undefined ? entry : once(entry))),
    ...at('menu').map((action) => ({ ...press(action, action.menuKey), group: action.group ?? 'work' })),
    ...at('slash').map((action) => ({ ...press(action, action.menuKey), group: 'insert' as const })),
  ]
  const [waiting] = running.values()
  return (
    <div className="frame-page-bar">
      <PageBar {...bar} {...(own ? { state: own.state, fact: own.fact } : {})} {...(writes ? { state: writes } : {})} isHeading={false} chip={chip} marks={marks} waits={areCasesToCome} people={people} actions={[buttons[0], buttons[1]]} menu={menuGroups(entries, (group) => t(GROUP_KEYS[group]), (id) => { const key = alsoCalled(id); return key && t(key) })} />
      {said ? (
        <p role={said.isFailure ? 'alert' : 'status'} data-press-result="" className="frame-said" {...(said.isFailure ? { 'data-action-failure': '' } : { 'data-action-said': '' })}>
          <span>{said.words}</span>
          <button type="button" aria-label={t('specs.frame.closeMessage')} title={t('specs.frame.closeMessage')} onClick={clear}><X aria-hidden="true" /></button>
        </p>
      ) : waiting !== undefined && (
        <p role="status" data-press-result="" className="frame-said" data-action-waits=""><LoaderCircle aria-hidden="true" /><span>{t('specs.frame.waits', { action: waiting })}</span></p>
      )}
    </div>
  )
}

const GROUP_KEYS: Record<DocumentMenuEntry['group'], string> = {
  work: 'specs.frame.menu.work',
  insert: 'specs.frame.menu.insert',
  agent: 'specs.frame.menu.agent',
  see: 'specs.frame.menu.see',
  take: 'specs.frame.menu.take',
  place: 'specs.frame.menu.place',
  repository: 'specs.frame.menu.repository',
  danger: 'specs.frame.menu.danger',
}
