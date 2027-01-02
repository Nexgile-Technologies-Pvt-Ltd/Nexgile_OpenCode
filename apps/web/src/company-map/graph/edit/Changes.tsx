/** What somebody has changed in the graph, and what comes of it (GRF-2): each step in one line, who works with these entries, and what somebody else did meanwhile. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Blocks, Link2, type LucideIcon, Merge, PencilLine, Plus, Scissors, SquarePen, Trash2 } from 'lucide-react'
import { COMPANY_MAP_LIMITS, COMPANY_MAP_USE_PARTS, type CompanyMapConflict, type CompanyMapUses } from '@nexgile/platform-client'
import { idIn, inForce, keyOf, kindOf, type MapTexts, type Step, type StepWhat, titleOf } from '@nexgile/agent-ontology/edit'
import { written } from '@nexgile/agent-spec/signs'
import { formatList, formatNumber } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { useMapText } from '../../../studio/ontology/map-text'
import { conflictOf, mapProblem } from '../../../studio/ontology/map-words'
import type { Desk, DeskState, Outcome } from './desk'
import type { GraphEditing } from './editing'
import { quoted } from './parts'

export const CARD = 'flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1'
const LINK = 'rounded-sm font-medium text-accent outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent wrap-anywhere'
const ICONS: Readonly<Record<StepWhat['do'], LucideIcon>> = { make: Plus, link: Link2, join: Merge, split: Scissors, rename: PencilLine, change: SquarePen, take_out: Trash2 }

export function stepWords(t: TFunction, what: StepWhat): string {
  const kindOfIt = (kind: string): string => t(kind === 'match' ? 'studio.map.kind.match' : `companyMap.kind.${kind as 'thing'}`)
  switch (what.do) {
    case 'make': return t('companyMap.graph.edit.did.make', { kind: kindOfIt(what.kind), title: written(what.title) })
    case 'link': return t('companyMap.graph.edit.did.link', { title: written(what.title), from: written(what.from), to: written(what.to) })
    case 'join': return t('companyMap.graph.edit.did.join', { from: written(what.from), into: written(what.into) })
    case 'split': return t('companyMap.graph.edit.did.split', { from: written(what.from), title: written(what.title) })
    case 'rename': return t('companyMap.graph.edit.did.rename', { title: written(what.title), was: written(what.was) })
    case 'change': return t('companyMap.graph.edit.did.change', { kind: kindOfIt(what.kind), title: written(what.title) })
    case 'take_out': return what.more > 0 ? t('companyMap.graph.edit.did.takeOutMore', { count: what.more, number: formatNumber(what.more), title: written(what.title) }) : t('companyMap.graph.edit.did.takeOut', { title: written(what.title) })
  }
}
/** The entry to which a step leads, when it is still there. */
const shownOf = ({ put }: Step, now: MapTexts): string | null => put.map(keyOf).find((key) => now.has(key) && kindOf(key) !== 'match') ?? null

export interface ChangesProps {
  desk: Desk
  state: DeskState
  editing: GraphEditing
  /** The person may approve what they wrote: they are alone in the organisation. */
  isAlone: boolean
  /** As many steps as the browser keeps. */
  isFull: boolean
  hrefOf(key: string): string
  /** The address of the list of entries that wait for a decision. */
  waitingHref: string
  onSave(): void
  /** What somebody else has changed too: both texts beside each other. */
  onCompare(): void
}
export function Changes({ desk, state, editing, isAlone, isFull, hrefOf, waitingHref, onSave, onCompare }: ChangesProps) {
  const { t } = useTranslation()
  const heading = useId()
  const { work, nets, now, note, saving, problem, outcome, clashes, meanwhile, isLoose } = state
  const steps = inForce(work)
  return (
    <section aria-labelledby={heading} className={CARD} data-map-changes={steps.length}>
      <h2 id={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none" data-changes-title="">{t('companyMap.graph.edit.changes.title')}</h2>
      {steps.length > 0 && (
        <ol role="list" className="flex min-w-0 flex-col gap-2 text-label-sm">
          {steps.map((step) => {
            const Icon = ICONS[step.what.do] ?? Blocks
            const key = shownOf(step, now)
            const words = stepWords(t, step.what)
            return (
              <li key={step.id} className="flex min-w-0 items-start gap-2" data-change={step.what.do}>
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
                {key === null ? <span dir="auto" className="min-w-0 wrap-anywhere">{words}</span> : <ShellLink dir="auto" href={hrefOf(key)} className={`min-w-0 ${LINK} font-normal! text-foreground! hover:underline`}>{words}</ShellLink>}
              </li>
            )
          })}
        </ol>
      )}
      {steps.length > 0 && nets.length === 0 && <p className="text-label-sm text-secondary" data-changes-nothing="">{t('companyMap.graph.edit.changes.same')}</p>}
      {steps.length === 0 && outcome === null && meanwhile?.is !== 'there' && <p className="text-label-sm text-secondary">{t(work.steps.length > 0 ? 'companyMap.graph.edit.changes.allBack' : 'companyMap.graph.edit.changes.none')}</p>}
      {isFull && <Notice>{t('companyMap.graph.edit.changes.full')}</Notice>}
      {nets.length > COMPANY_MAP_LIMITS.saved && <Notice><p data-changes-too-many={nets.length}>{t('companyMap.graph.edit.changes.tooMany', { number: formatNumber(nets.length), max: formatNumber(COMPANY_MAP_LIMITS.saved) })}</p></Notice>}
      {isLoose && <Notice>{t('companyMap.graph.edit.changes.loose')}</Notice>}
      {clashes.size > 0 && (
        <Notice>
          <div className="flex min-w-0 flex-col items-start gap-2" data-changes-clash={clashes.size}>
            <p>{t('companyMap.graph.edit.clash.some', { count: clashes.size, names: formatList([...clashes].map(([key, one]) => quoted(t, written(titleOf(one?.text ?? now.get(key) ?? state.base.get(key) ?? { id: idIn(key), content: {} }))))) })}</p>
            <SecondaryButton onClick={onCompare} data-compare="">{t('companyMap.graph.edit.clash.compare')}</SecondaryButton>
          </div>
        </Notice>
      )}
      {clashes.size === 0 && meanwhile !== null && meanwhile.is !== 'changed' && (
        <Notice tone="info"><p data-changes-meanwhile={meanwhile.is}>{t(`companyMap.graph.edit.meanwhile.${meanwhile.is}`, { count: meanwhile.keys.length, names: formatList(meanwhile.keys.map((key) => quoted(t, written(titleOf(state.base.get(key) ?? { id: idIn(key), content: {} }))))) })}</p></Notice>
      )}
      <div role="alert" className="empty:hidden">{problem !== null && saving === null && <Problem state={state} onAgain={onSave} />}</div>
      <p role="status" className="text-label-sm text-secondary empty:hidden">{saving === null ? null : t(saving === 'long' ? 'companyMap.graph.edit.stillSaving' : 'companyMap.graph.edit.saving')}</p>
      {outcome && <Saved outcome={outcome} isAlone={isAlone} waitingHref={waitingHref} />}
      {nets.length > 0 && (
        <>
          <label className="flex min-w-0 flex-col gap-1 text-label-sm">
            <span className="text-secondary">{t('companyMap.graph.edit.note')}</span>
            <textarea rows={2} dir="auto" maxLength={COMPANY_MAP_LIMITS.note} value={note} disabled={saving !== null} onChange={({ target }) => desk.say(target.value)} className="w-full min-w-0 rounded-md border border-control bg-background px-2.5 py-1.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-changes-note="" />
          </label>
          <p className="text-label-sm text-secondary">{t(isAlone ? 'companyMap.graph.edit.thenAlone' : 'companyMap.graph.edit.then')}</p>
          <button type="button" disabled={saving !== null} onClick={desk.undoAll} className={`self-start text-label-sm ${LINK} underline underline-offset-2`} data-changes-back="">{t('companyMap.graph.edit.allBack')}</button>
        </>
      )}
      {nets.length > 0 && <Uses editing={editing} keys={nets.flatMap(({ key, before }) => (before === null ? [] : [key]))} isAlone={isAlone} />}
    </section>
  )
}

function Problem({ state: { problem, wrong, base, now }, onAgain }: { state: DeskState; onAgain(): void }) {
  const t = useMapText()
  const said = mapProblem(t, problem)
  const titleAt = (key: string): string => quoted(t, written(titleOf(now.get(key) ?? base.get(key) ?? { id: idIn(key), content: {} })))
  const reasons = (conflictOf(problem) as CompanyMapConflict | null)?.entries ?? []
  const lines = reasons.length > 0 ? reasons.map(({ kind, id, reason }) => ({ key: `${kind}/${id}`, words: t(`studio.map.refused.${reason}`) })) : wrong.map(({ key, message }) => ({ key, words: written(message) }))
  return (
    <Notice>
      <div className="flex min-w-0 flex-col items-start gap-2" data-changes-problem="">
        {lines.length === 0 && <p>{'text' in said ? said.text : t(said.key, said.values)}</p>}
        {lines.slice(0, MOST_LINES).map(({ key, words }, at) => <p key={at} dir="auto" className="wrap-anywhere">{key !== null && <span className="font-medium">{titleAt(key)}: </span>}{words}</p>)}
        <p>{t('companyMap.graph.edit.stillHere')}</p>
        <SecondaryButton onClick={onAgain} data-save-again="">{t('companyMap.failed.again')}</SecondaryButton>
      </div>
    </Notice>
  )
}
const MOST_LINES = 5

const BECAME = ['counts', 'out', 'draft', 'leaving'] as const
function Saved({ outcome: { saved: { entries, version, waits: isMeasured }, names, outs }, isAlone, waitingHref }: { outcome: Outcome; isAlone: boolean; waitingHref: string }) {
  const { t } = useTranslation()
  const waits = entries.some(({ became }) => became === 'draft' || became === 'leaving')
  return (
    <div role="status" className="flex min-w-0 flex-col items-start gap-1.5 rounded-lg bg-success-tint p-3 text-label-sm" data-changes-saved="">
      <p className="font-medium">{version?.number != null ? t('companyMap.graph.edit.saved.version', { number: formatNumber(version.number) }) : t('companyMap.graph.edit.saved.title')}</p>
      {BECAME.map((became) => {
        const some = entries.filter((one) => one.became === became)
        const called = some.slice(0, 3).map(({ kind, id }) => quoted(t, written(names.get(`${kind}/${id}`) ?? id)))
        const more = some.length - called.length
        return some.length > 0 && <p key={became} dir="auto" className="wrap-anywhere" data-saved-as={became}>{t(`companyMap.graph.edit.saved.${became === 'draft' && isAlone ? 'draftAlone' : became === 'counts' && isMeasured ? 'measured' : became}`, { count: some.length, names: formatList(more > 0 ? [...called, t('companyMap.graph.edit.more', { count: more, number: formatNumber(more) })] : called) })}</p>
      })}
      {outs.size > 0 && entries.some(({ became }) => became === 'leaving') && <p className="text-secondary">{t('companyMap.graph.edit.saved.leavingMeans')}</p>}
      {waits && <ShellLink href={waitingHref} className={LINK} data-saved-waiting="">{t('companyMap.graph.edit.saved.look')}</ShellLink>}
    </div>
  )
}

/** Who works with what is changed here, and that they go on with what counts until somebody has approved it. */
function Uses({ editing, keys, isAlone }: { editing: GraphEditing; keys: readonly string[]; isAlone: boolean }) {
  const { t } = useTranslation()
  const heading = useId()
  const asked = [...keys].sort().join(',')
  const [read, setRead] = useState<{ of: string; uses: CompanyMapUses | 'failed' } | null>(null)
  useEffect(() => {
    if (asked === '') return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      editing.uses(asked.split(','), stop.signal).then((uses) => { if (!stop.signal.aborted) setRead({ of: asked, uses }) }, () => { if (!stop.signal.aborted) setRead({ of: asked, uses: 'failed' }) })
    }, 400)
    return () => { clearTimeout(timer); stop.abort() }
  }, [asked, editing])
  if (asked === '') return null
  const now = read?.of === asked ? read.uses : null
  const parts: ReactNode = (() => {
    if (now === null) return t('companyMap.graph.edit.uses.reading')
    if (now === 'failed') return t('companyMap.graph.edit.uses.failed')
    const counts = COMPANY_MAP_USE_PARTS.filter((part) => part !== 'map').flatMap((part) => { const count = now.uses.filter((one) => one.part === part).length; return count > 0 ? [t(`companyMap.graph.edit.uses.of.${part}`, { count, number: formatNumber(count) })] : [] })
    const others = (now.others ?? 0) + (now.more > 0 ? now.more : 0)
    if (others > 0) counts.push(t('companyMap.graph.edit.uses.others', { count: others, number: formatNumber(others) }))
    if (counts.length === 0) return t('companyMap.graph.edit.uses.nobody')
    return `${t('companyMap.graph.edit.uses.some', { names: formatList(counts) })} ${t(isAlone ? 'companyMap.graph.edit.uses.thenAlone' : 'companyMap.graph.edit.uses.then')}`
  })()
  return (
    <div role="group" aria-labelledby={heading} className="flex min-w-0 flex-col gap-1 rounded-lg bg-sunken p-3 text-label-sm" data-changes-uses={now === null ? 'reading' : now === 'failed' ? 'failed' : now.uses.length}>
      <h3 id={heading} className="font-semibold">{t('companyMap.graph.edit.uses.title')}</h3>
      <p>{parts}</p>
    </div>
  )
}
