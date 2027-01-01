/** Pieces the pages of change requests share, a guest's included (SCP-3): the state, the facts, the effect, the decisions. */
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { testCaseKey, type ChangeEffect, type ChangeKind, type ChangeRequest, type ChangeRequestVerdict, type OpenPointDocument, type PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { documentPath } from '../agent/chat/answer-changes'
import { approverName } from '../approvals/model'
import { nameWords } from '../approvals/name-words'
import { ShellLink } from '../components/parts'
import { ChangedSince } from '../components/SavedMeanwhile'
import { demandsHref } from '../demands/model'
import { shownText } from '../editor/shown-text'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { STATUS_KEYS } from '../items/model'
import { specPath, testCasePath, workItemPath } from '../paths'
import { Fact } from '../releases/parts'
import { DecisionWords } from '../scope/frozen'
import { useVersionTimes } from '../versions/parts'
import { anchorName, BASELINE_KEYS, CHANGE_KEYS, costWords, DECISION_KEYS, documentTitle, phaseFiles, STATE_KEYS, type ShownState } from './model'

export type ChangesClient = Pick<PlatformClient, 'call' | 'download'>
export const LINK = 'min-w-0 wrap-anywhere rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Where the project's pages are. Null for a person from outside, who has none of them. */
export type Place = { orgSlug: string; projectKey: string } | null

const STATE_LOOKS: Readonly<Record<ShownState, string>> = {
  draft: 'border border-dashed border-border',
  in_review: 'bg-accent-tint text-accent',
  accepted: 'border border-success/40 text-success',
  refused: 'border border-destructive/40 text-destructive',
  postponed: 'border border-border text-foreground/70',
  done: 'border border-border',
}

/** The state in words, never by colour alone. */
export function ChangeStateBadge({ state }: { state: ShownState }) {
  const { t } = useTranslation()
  return <span className={`shrink-0 rounded px-1.5 py-0.5 text-label-sm ${STATE_LOOKS[state]}`} data-change-state={state}>{t(STATE_KEYS[state])}</span>
}

export function ChangeKindBadge({ change }: { change: ChangeKind }) {
  const { t } = useTranslation()
  return <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-label-sm" data-change-kind={change}>{t(CHANGE_KEYS[change])}</span>
}

/** "4.5 person days", "€3,000.00", "New date: 1 Mar 2027": what a request costs, in the words of the list and the page. */
export function useCosts() {
  const { t, i18n } = useTranslation()
  const { day } = useVersionTimes()
  const locale = i18n.language || 'en'
  return {
    effort: (days: number) => t('specs.changes.effort', { count: days, days: formatNumber(days, { locale }) }),
    cost: (cost: NonNullable<ChangeRequest['cost']>) => costWords(cost, locale),
    date: (r: Pick<ChangeRequest, 'newDate' | 'dateStays'>) => (r.newDate ? t('specs.changes.newDate', { day: day(r.newDate) }) : r.dateStays ? t('specs.changes.dateStays') : null),
  }
}

/** A text of the request as the person wrote it; long ones keep their line breaks. */
export function Words({ title, children, name }: { title: string; children: string | null; name: string }) {
  if (!children) return null
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <h3 className="text-label font-semibold">{title}</h3>
      <p className="min-w-0 max-w-3xl whitespace-pre-wrap wrap-anywhere text-label-sm" dir="auto" data-change-words={name}>{children}</p>
    </section>
  )
}

const SUGGESTION_KEYS: Readonly<Record<ChangeRequest['suggestions'][number]['state'], string>> = {
  pending: 'specs.changes.suggestion.pending',
  accepted: 'specs.changes.suggestion.accepted',
  rejected: 'specs.changes.suggestion.rejected',
  withdrawn: 'specs.changes.suggestion.withdrawn',
  gone: 'specs.changes.suggestion.gone',
}

/** What a suggestion takes away and puts in. */
export function SuggestionWords({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation()
  if (!before && !after) return <span>{t('specs.suggestions.panel.noText')}</span>
  return (
    <span className="min-w-0 wrap-anywhere" dir="auto">
      {before && <><span className="sr-only">{t('specs.suggestions.panel.before')} </span><del className="text-foreground/70">{shownText(before, t, after)}</del> </>}
      {after && <><span className="sr-only">{t('specs.suggestions.panel.after')} </span><ins className="underline decoration-2 underline-offset-2">{shownText(after, t, before)}</ins></>}
    </span>
  )
}

/** What a request changes, in its own words: a word on how for a place, and the suggestions it takes over. */
export function ChangedWords({ places, suggestions, documents, hidden = 0 }: Pick<ChangeRequest, 'places' | 'suggestions'> & { documents: ReadonlyMap<string, OpenPointDocument>; /** How many more there are in documents the reader was not given. */ hidden?: number }) {
  const { t } = useTranslation()
  const said = places.filter((p) => p.words)
  return (
    <>
      {said.length > 0 && (
        <section className="flex min-w-0 flex-col gap-1">
          <h3 className="text-label font-semibold">{t('specs.changes.form.places')}</h3>
          <ul className="flex min-w-0 flex-col gap-1 text-label-sm">
            {said.map((p, i) => <li key={i} className="min-w-0 wrap-anywhere" dir="auto"><span className="text-foreground/70">{documents.has(p.documentId) ? documentTitle(documents.get(p.documentId)!, t) : t('specs.changes.places.gone')}{p.anchor && ` ${p.anchor}`}: </span>{p.words}</li>)}
          </ul>
        </section>
      )}
      {suggestions.length > 0 && (
        <section className="flex min-w-0 flex-col gap-1">
          <h3 className="text-label font-semibold">{t('specs.changes.places.suggestions')}</h3>
          <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm">
            {suggestions.map((s) => (
              <li key={s.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2" data-change-suggestion={s.id} data-state={s.state}>
                <SuggestionWords before={s.before} after={s.after} />
                <span className="text-foreground/70">{t(SUGGESTION_KEYS[s.state])}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {hidden > 0 && <p className="text-label-sm text-foreground/70" data-change-hidden-changes={hidden}>{t('specs.changes.places.hidden', { count: hidden })}</p>}
    </>
  )
}

type Facts = Pick<ChangeRequest, 'askedBy' | 'effortDays' | 'cost' | 'newDate' | 'dateStays'>

/** Who asks, what it takes and which date it moves. */
export function CostFacts({ request: r, children }: { request: Facts; children?: ReactNode }) {
  const { t } = useTranslation()
  const costs = useCosts()
  const none = t('specs.changes.notSaid')
  return (
    <dl className="grid min-w-0 gap-3 sm:grid-cols-2" data-change-facts="">
      <Fact label={t('specs.changes.form.askedBy')}><span dir="auto">{r.askedBy ?? none}</span></Fact>
      <Fact label={t('specs.changes.form.effort')}>{r.effortDays === null ? none : costs.effort(r.effortDays)}</Fact>
      <Fact label={t('specs.changes.form.cost')}>{r.cost === null ? none : costs.cost(r.cost)}</Fact>
      <Fact label={t('specs.changes.form.date')}>{costs.date(r) ?? none}</Fact>
      {children}
    </dl>
  )
}

/** A request as its page shows it, a guest's included: what somebody decides about or sends. */
export type AskedRequest = Facts & Pick<ChangeRequest, 'key' | 'title' | 'why' | 'what' | 'risk' | 'places' | 'suggestions' | 'version'> & { release: string | null; named: readonly OpenPointDocument[] }

/** Everything that is asked for, each with the name that the page gives it. */
export function useAskedFields() {
  const { t } = useTranslation()
  const costs = useCosts()
  return (r: AskedRequest): (readonly [string, string])[] => {
    const nameOf = (documentId: string) => {
      const document = r.named.find((d) => d.id === documentId)
      return document ? documentTitle(document, t) : t('specs.changes.places.gone')
    }
    const places = r.places.map((p) => `${nameOf(p.documentId)}, ${p.anchor === null ? t('specs.changes.places.whole') : anchorName(p.anchor, null, t)}: ${t(CHANGE_KEYS[p.change])}${p.words ? `. ${p.words}` : ''}`)
    const suggestions = r.suggestions.map((s) =>
      [nameOf(s.documentId), s.before && `${t('specs.suggestions.panel.before')} ${shownText(s.before, t, s.after)}`, s.after && `${t('specs.suggestions.panel.after')} ${shownText(s.after, t, s.before)}`].filter(Boolean).join(' '),
    )
    return [
      [t('specs.changes.form.title'), r.title],
      [t('specs.changes.form.askedBy'), r.askedBy ?? ''],
      [t('specs.changes.form.effort'), r.effortDays === null ? '' : costs.effort(r.effortDays)],
      [t('specs.changes.form.cost'), r.cost === null ? '' : costs.cost(r.cost)],
      [t('specs.changes.form.date'), costs.date(r) ?? ''],
      [t('specs.changes.form.release'), r.release ?? ''],
      [t('specs.changes.form.why'), r.why ?? ''],
      [t('specs.changes.form.what'), r.what ?? ''],
      [t('specs.changes.form.risk'), r.risk ?? ''],
      [t('specs.changes.form.places'), places.join('\n')],
      [t('specs.changes.places.suggestions'), suggestions.join('\n')],
    ]
  }
}

/** In a dialog about a request: what the author changed in it while the dialog was open. */
export const AskedOtherwise = ({ request }: { request: AskedRequest }) => <ChangedSince row={request} fields={useAskedFields()} />

/** A document's name, with a link to where the reader opens it. */
export function DocumentName({ document, at, hrefOf }: { document: OpenPointDocument; at: Place; hrefOf?: (documentId: string) => string }) {
  const { t } = useTranslation()
  const name = <span dir="auto">{documentTitle(document, t)}</span>
  const href = at ? documentPath({ documentId: document.id, kind: document.kind as never, name: document.name, specSlug: document.specSlug }, at) : hrefOf?.(document.id)
  return href ? <ShellLink href={href} className={LINK}>{name}</ShellLink> : <span className="min-w-0 wrap-anywhere">{name}</span>
}

/** Entries of a list shown before **Show all**. */
export const SHOWN = 10

/** A part of the effect: its heading with how many there are, and the first of them. */
/** `rest`: what is counted and not in `items`; without any items it is what only named people can open (SCP-2). */
function EffectList<T>({ name, title, total, items, rest = total - items.length, children }: { name: string; title: string; total: number; items: readonly T[]; rest?: number; children(item: T): ReactNode }) {
  const { t } = useTranslation()
  const [all, setAll] = useKeptOpen(`effect.${name}`)
  if (total === 0) return null
  const shown = all ? items : items.slice(0, SHOWN)
  return (
    <section className="flex min-w-0 flex-col gap-1.5" data-effect-list={name} data-total={total}>
      <h4 className="text-label-sm font-semibold">{title}</h4>
      {shown.length > 0 && <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm">{shown.map(children)}</ul>}
      {items.length > shown.length && <SecondaryButton className="h-8 w-fit px-3 text-label-sm" onClick={() => setAll(true)} data-effect-all={name}>{t('specs.changes.effect.showAll', { count: items.length })}</SecondaryButton>}
      {shown.length === items.length && rest > 0 && <p className="text-label-sm text-foreground/70" data-effect-rest={rest}>{t(items.length === 0 ? 'specs.changes.effect.limited' : 'specs.changes.effect.more', { count: rest })}</p>}
    </section>
  )
}

export interface EffectViewProps {
  effect: Pick<ChangeEffect, 'documents' | 'totals'> & Partial<Pick<ChangeEffect, 'specs' | 'workItems' | 'tests' | 'demands' | 'baseline'>>
  at: Place
  /** Touched documents the reader was not given (a person from outside). */
  hidden?: number
  /** Where a person from outside opens a document they were given. */
  hrefOf?: (documentId: string) => string
}

type EffectDocument = ChangeEffect['documents'][number]

function RequirementLine({ requirement: r }: { requirement: EffectDocument['requirements'][number] }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5" data-effect-requirement={r.anchor ?? ''} data-change={r.change}>
      <ChangeKindBadge change={r.change} />
      <span className="min-w-0 wrap-anywhere" dir="auto">
        {r.anchor !== null && <span className="font-medium">{anchorName(r.anchor, r.title, t)}</span>}
        {(r.anchor === null || !r.anchor.startsWith('#')) && <>{r.anchor !== null && ': '}{r.title}</>}
      </span>
      {r.decision && <span className="text-foreground/70" data-effect-decision="">{t('specs.scope.frozen.decided')} <DecisionWords decision={r.decision} /></span>}
      {r.baseline && r.baseline !== 'same' && <span className="text-foreground/70" data-effect-baseline={r.baseline}>{t(BASELINE_KEYS[r.baseline])}</span>}
      {r.criteria.length > 0 && (
        <ul aria-label={t('specs.changes.effect.criteria')} className="flex w-full min-w-0 flex-col gap-0.5 ps-4 text-foreground/70">
          {r.criteria.map((c) => (
            <li key={`${c.change} ${c.id}`} className="min-w-0 wrap-anywhere" dir="auto" data-effect-criterion={c.id}>
              <span className="font-medium">{c.change === 'changed' ? c.id : t('specs.changes.effect.criterion', { id: c.id, change: t(CHANGE_KEYS[c.change]) })}</span>
              {c.text && <> {c.text}</>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/** What a request touches: the requirements by document, the specs it opens again, and what hangs on them. */
export function EffectView({ effect: e, at, hidden = 0, hrefOf }: EffectViewProps) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const { dateTime } = useVersionTimes()
  const n = e.totals
  const requirements = n.changed + n.added + n.removed
  const counts = [
    ...(requirements > 0 ? [t('specs.changes.effect.requirements', { count: requirements })] : []),
    ...(n.specs > 0 ? [t('specs.releases.counts.specs', { count: n.specs })] : []),
    ...(n.workItems > 0 ? [t('specs.releases.counts.workItems', { count: n.workItems })] : []),
    ...(n.tests > 0 ? [t('specs.releases.counts.testCases', { count: n.tests })] : []),
    ...(n.demands - n.clauses > 0 ? [t('specs.changes.effect.demandCount', { count: n.demands - n.clauses })] : []),
    ...(n.clauses > 0 ? [t('specs.changes.effect.clauseCount', { count: n.clauses })] : []),
  ]
  if (e.documents.length === 0 && hidden === 0) return <p className="text-label-sm text-foreground/70" data-effect-empty="">{t('specs.changes.effect.none')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-4" data-change-effect="">
      <p className="text-label-sm font-medium" data-effect-counts="">{counts.length > 0 ? t('specs.changes.effect.touches', { list: counts.join(', ') }) : t('specs.changes.effect.nothingLinked')}</p>
      {e.baseline && <p className="text-label-sm text-foreground/70" data-effect-against="">{t('specs.changes.effect.against', { name: e.baseline.name, time: dateTime(e.baseline.frozenAt) })}</p>}
      <EffectList name="documents" title={t('specs.changes.effect.documents')} total={e.documents.length + hidden} items={e.documents} rest={0}>
        {(d) => (
          <li key={d.document.id} className="flex min-w-0 flex-col gap-1" data-effect-document={d.document.id}>
            <span className="font-medium"><DocumentName document={d.document} at={at} hrefOf={hrefOf} /></span>
            {d.whole && <span className="text-foreground/70" data-effect-whole="">{t('specs.changes.effect.whole')}</span>}
            {d.requirements.length > 0 && <ul className="flex min-w-0 flex-col gap-1.5 border-l-2 border-border pl-3">{d.requirements.map((r, i) => <RequirementLine key={`${r.anchor ?? ''}:${i}`} requirement={r} />)}</ul>}
          </li>
        )}
      </EffectList>
      {hidden > 0 && <p className="text-label-sm text-foreground/70" data-effect-hidden={hidden}>{t('specs.changes.effect.hidden', { count: hidden })}</p>}
      {at && e.specs && (
        <EffectList name="specs" title={t('specs.changes.effect.specs')} total={n.specs} items={e.specs}>
          {(s) => (
            <li key={s.id} className="min-w-0" data-effect-spec={s.slug} data-phases={s.phases.join(' ')}>
              <ShellLink href={specPath(at.orgSlug, at.projectKey, s.slug)} className={LINK}><span dir="auto">{s.title}</span></ShellLink>
              <span className="text-foreground/70"> · {s.because === 'feature' ? t('specs.changes.effect.byFeature') : s.phases.length > 0 ? t('specs.changes.effect.reopens', { files: phaseFiles(s.phases, documentName) }) : t('specs.changes.effect.notApproved')}</span>
            </li>
          )}
        </EffectList>
      )}
      {at && e.workItems && (
        <EffectList name="items" title={t('specs.changes.effect.items')} total={n.workItems} items={e.workItems}>
          {(w) => (
            <li key={w.id} className="min-w-0" data-effect-item={w.number}>
              <ShellLink href={workItemPath(at.orgSlug, at.projectKey, `${at.projectKey}-${w.number}`)} className={LINK}><span className="font-mono">{at.projectKey}-{w.number}</span> <span dir="auto">{w.title}</span></ShellLink>
              <span className="text-foreground/70"> · {t(STATUS_KEYS[w.status])}</span>
            </li>
          )}
        </EffectList>
      )}
      {at && e.tests && (
        <EffectList name="tests" title={t('specs.changes.effect.tests')} total={n.tests} items={e.tests}>
          {(c) => <li key={c.id} className="min-w-0" data-effect-test={c.number}><ShellLink href={testCasePath(at.orgSlug, at.projectKey, c.number)} className={LINK}><span className="font-mono">{testCaseKey(c.number)}</span> <span dir="auto">{c.title}</span></ShellLink></li>}
        </EffectList>
      )}
      {at && e.demands && (
        <EffectList name="demands" title={t('specs.changes.effect.demands')} total={n.demands} items={e.demands}>
          {(d) => (
            <li key={d.id} className="min-w-0 wrap-anywhere" data-effect-demand={d.kind}>
              <ShellLink href={demandsHref(at.orgSlug, at.projectKey, { list: d.listId, demand: d.id })} className={LINK}><span dir="auto">{d.listName}{d.number !== null && ` ${d.number}`}</span></ShellLink>
              {d.kind === 'contract' && <span className="font-medium"> · {t('specs.changes.effect.clause')}</span>}
              <span className="text-foreground/70" dir="auto"> {d.text}</span>
            </li>
          )}
        </EffectList>
      )}
    </div>
  )
}

/** Who decided what, when and why. */
export function VerdictList({ verdicts }: { verdicts: readonly ChangeRequestVerdict[] }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  return (
    <ol className="flex min-w-0 flex-col gap-3" data-change-verdicts={verdicts.length}>
      {verdicts.map((v) => {
        const name = approverName({ displayName: v.by.name ?? t('specs.members.unnamed'), ...(v.guestDomain ? { guest: { domain: v.guestDomain } } : {}), ...(v.standingInFor ? { standingInFor: v.standingInFor } : {}) }, nameWords(t))
        return (
          <li key={v.id} className="flex min-w-0 flex-col gap-1 text-label-sm" data-change-verdict={v.decision}>
            <p className="min-w-0 wrap-anywhere">
              <span dir="auto">{t(DECISION_KEYS[v.decision].line, { name })}</span>
              {v.stepName && <span dir="auto"> ({v.stepName})</span>} <time dateTime={v.at} className="text-foreground/70">{dateTime(v.at)}</time>
            </p>
            <p className="min-w-0 border-l-2 border-border pl-3 whitespace-pre-wrap wrap-anywhere" dir="auto" data-change-reason="">{v.reason}</p>
          </li>
        )
      })}
    </ol>
  )
}
