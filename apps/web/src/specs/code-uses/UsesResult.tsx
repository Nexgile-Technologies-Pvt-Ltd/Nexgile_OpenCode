/**
 * What the platform answered about uses (DBR-4), for the Uses page and for the panel beside a rule or a component: what
 * the uses are of, from which commit, and each of them with its file; the things to choose from when several have the
 * name; and, without a graph to ask, why there is none and what to do about it.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_USE_KINDS, CODE_USES_LIMITS, type CodeUse, type CodeUsesAnswer, type CodeUsesAnswered, type CodeUsesThing } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ASKS_AGAIN, fileName, groupUses, NO_GRAPH_KEYS, STARTS_AGAIN, UNAVAILABLE_KEYS, howKey, whatWord, usedThing } from './model'
import type { UsesSnapshot } from './store'

export const USES_LINK = 'rounded-sm font-medium text-accent underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** A line of a file, on its Git host in a new tab, or in an imported database here. */
export function FileLink({ url, file, line, children }: { url: string | null; file: string; line: number | null; children: ReactNode }) {
  const { t } = useTranslation()
  const words = <bdi>{children}</bdi>
  if (!url) return <span className="wrap-anywhere" data-uses-file={file}>{words}</span>
  const place = line === null ? file : `${file}:${line}`
  const here = pathHere(url)
  if (here) return <ShellLink href={here} aria-label={place} className={`${USES_LINK} wrap-anywhere`} data-uses-file={file}>{words}</ShellLink>
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" aria-label={t('specs.codeUses.opens', { place })} className={`${USES_LINK} wrap-anywhere`} data-uses-file={file}>
      {words}
    </a>
  )
}

/** The path of an address of this app; null for any other. */
export function pathHere(url: string, origin = typeof window === 'undefined' ? null : window.location.origin): string | null {
  return origin !== null && url.startsWith(`${origin}/`) ? url.slice(origin.length) : null
}

/** What one thing is and where it is declared: `procedure YEARLY in PAYROLL_API`, its file, and how often it is used. */
function ThingLine({ thing }: { thing: CodeUsesThing }) {
  const { t } = useTranslation()
  return (
    <>
      <span className="text-foreground/70">{whatWord(thing.what, t)}</span>
      {thing.in && <span className="wrap-anywhere text-foreground/70">{t('specs.codeUses.in', { name: thing.in })}</span>}
      {thing.places > 1 && <span className="text-foreground/70">{t(thing.what === 'data_set' ? 'specs.codeUses.namedIn' : 'specs.codeUses.places', { count: thing.places, places: formatNumber(thing.places) })}</span>}
    </>
  )
}

/** Things to choose from. `pick` makes the control that asks about one: a link on the page, a button in a panel. */
function Things({ things, name, pick }: { things: readonly CodeUsesThing[]; name: string; pick: UsesPick }) {
  const { t } = useTranslation()
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-uses-choices={name}>
      {things.map((thing) => (
        <li key={thing.match} className="flex min-w-0 flex-col gap-1 p-3 text-label-sm" data-uses-match={thing.match}>
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            {pick(thing, <bdi className="font-mono wrap-anywhere">{thing.name}</bdi>, `${thing.name}, ${whatWord(thing.what, t)}${thing.file ? `, ${thing.file}` : ''}`)}
            <ThingLine thing={thing} />
          </p>
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-foreground/70">
            {thing.file && <span className="font-mono wrap-anywhere"><bdi>{thing.line ? `${thing.file}:${thing.line}` : thing.file}</bdi></span>}
            {thing.uses !== null && (thing.uses > 0 || !isMember(thing)) && <span>{t('specs.codeUses.directUses', { count: thing.uses, uses: formatNumber(thing.uses) })}</span>}
          </p>
        </li>
      ))}
    </ul>
  )
}

export type UsesPick = (thing: CodeUsesThing, name: ReactNode, label: string) => ReactNode

/** One use. Under a folder's heading its file has no folder (`full`: with it); `how` is said where no heading does. */
function UseRow({ use, how, full = how !== undefined }: { use: CodeUse; how?: string; full?: boolean }) {
  const { t } = useTranslation()
  const place = `${full ? use.file : fileName(use.file)}:${use.line}`
  return (
    <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-2 text-label-sm" data-uses-row={`${use.how}/${use.steps}`} data-uses-test={use.test ? '' : undefined}>
      {how && <span className="w-full text-foreground/70">{how}</span>}
      <bdi className="font-mono font-medium wrap-anywhere">{use.name}</bdi>
      <span className="text-foreground/70">{whatWord(use.what, t)}</span>
      {use.in && <span className="text-foreground/70 wrap-anywhere">{t('specs.codeUses.in', { name: use.in })}</span>}
      {use.through && <span className="text-foreground/70 wrap-anywhere" data-uses-through={use.steps}>{t('specs.codeUses.through', { name: use.through })}</span>}
      <span className="min-w-0 font-mono"><FileLink url={use.url} file={use.file} line={use.line}>{place}</FileLink></span>
      {use.test && <span className="rounded bg-foreground/10 px-1.5">{t('specs.codeUses.inTest')}</span>}
    </li>
  )
}

/** The uses by kind and folder: a heading for each kind, so a reader of the page can go from one to the next. */
export function UseGroups({ uses, total, what }: { uses: readonly CodeUse[]; total?: number; what: string | undefined }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-5" data-uses-groups={uses.length}>
      {groupUses(uses, total).map((group) => (
        <section key={`${group.direct}/${group.how}`} className="flex min-w-0 flex-col gap-2" data-uses-group={`${group.direct ? 'direct' : 'indirect'}/${group.how}`}>
          <h3 className="text-label font-semibold">
            {t(howKey(group.how, group.direct, what))} <span className="font-normal text-foreground/70 tabular-nums">({group.whole ? formatNumber(group.uses) : t('specs.codeUses.groupShown', { uses: formatNumber(group.uses) })})</span>
          </h3>
          {group.folders.map(({ folder, uses: list }) => (
            <div key={folder} className="flex min-w-0 flex-col gap-1">
              <h4 className="font-mono text-label-sm text-foreground/70 wrap-anywhere" data-uses-folder={folder}>{folder ? <bdi>{folder}/</bdi> : t('specs.codeUses.rootFolder')}</h4>
              <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
                {list.map((use) => <UseRow key={`${use.file}:${use.line}:${use.name}:${use.how}`} use={use} />)}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

/** The nearest uses in one list, for a panel. */
export function NearestUses({ uses, what }: { uses: readonly CodeUse[]; what: string | undefined }) {
  const { t } = useTranslation()
  if (uses.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-uses-nearest={uses.length}>
      {uses.map((use) => <UseRow key={`${use.file}:${use.line}:${use.name}:${use.how}`} use={use} how={t(howKey(use.how, use.steps <= 1, what))} />)}
    </ul>
  )
}

/**
 * Code that calls something of that name on what has no type in the code, as in Python: it may be the thing, and the code
 * graph has no link. Said apart from the uses, and before anybody reads "Nothing uses it".
 */
function MaybeUses({ maybe, name, limit, heading: Heading }: { maybe: CodeUsesAnswered['maybe']; name: string; limit: number; heading: 'h3' | 'h4' | 'h5' }) {
  const { t } = useTranslation()
  if (maybe.total === 0) return null
  const shown = maybe.uses.slice(0, limit)
  return (
    <section className="flex min-w-0 flex-col gap-2" data-uses-maybe={maybe.total}>
      <Heading className="text-label font-semibold">
        {t('specs.codeUses.maybe')} <span className="font-normal text-foreground/70 tabular-nums">({formatNumber(maybe.total)})</span>
      </Heading>
      <p className="max-w-3xl text-label-sm">{t('specs.codeUses.maybeHint', { name })}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
        {shown.map((use) => <UseRow key={`${use.file}:${use.line}:${use.name}`} use={use} full />)}
      </ul>
      {shown.length < maybe.total && <p className="text-label-sm text-foreground/70">{t('specs.codeUses.maybeCut', { shown: formatNumber(shown.length), total: formatNumber(maybe.total) })}</p>}
    </section>
  )
}

/** The commit the answer is from, and whether the repository's code is newer than that. */
export function GraphFacts({ graph }: Pick<CodeUsesAnswered, 'graph'>) {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm text-foreground/70" data-uses-commit={graph.commit ?? ''} data-uses-newer={graph.newer ? '' : undefined}>
      {graph.commit ? t('specs.codeUses.asOf', { commit: graph.commit.slice(0, 7), when: formatDateTime(graph.builtAt) }) : t('specs.codeUses.asOfTime', { when: formatDateTime(graph.builtAt) })}
      {graph.newer && <strong className="font-medium text-foreground"> {t('specs.codeUses.newer')}</strong>}
    </p>
  )
}

/**
 * Without an answer from a graph: what the agent's machine is doing, why there is no graph, and what can be done. `words`:
 * other words for a question that is not about uses.
 */
export function MachineState({ answer, starting, asking, words: other = {}, onStart, onAsk }: { answer: Exclude<CodeUsesAnswer, CodeUsesAnswered>; starting: boolean; asking: boolean; words?: Readonly<Record<string, string>>; onStart(): void; onAsk(): void }) {
  const { t: translate } = useTranslation()
  const t = (key: string, values?: Record<string, unknown>): string => translate(other[key] ?? key, values)
  const start = (label: string) => (
    <SecondaryButton className="self-start" onClick={onStart} disabled={starting} aria-disabled={starting} data-uses-start="">
      {starting ? t('specs.codeUses.starting') : label}
    </SecondaryButton>
  )
  const again = (
    <SecondaryButton className="self-start" onClick={onAsk} disabled={asking} aria-disabled={asking} data-uses-again="">
      {t('specs.project.retry')}
    </SecondaryButton>
  )
  const say = (words: string, control?: ReactNode) => (
    <div className="flex min-w-0 flex-col gap-3" data-uses-state={answer.state} data-uses-reason={'reason' in answer ? answer.reason : undefined}>
      <Notice tone="info">{words}</Notice>
      {control}
    </div>
  )
  switch (answer.state) {
    case 'asleep':
      return say(t('specs.codeUses.asleep'), start(t('specs.codeUses.start')))
    case 'not_fetched':
      return say(t('specs.codeUses.notFetched'), start(t('specs.codeUses.fetch')))
    case 'starting':
      return say(t('specs.codeUses.startingUp'))
    case 'building':
      return say(answer.total > 0 ? t('specs.codeUses.building', { current: formatNumber(Math.min(answer.current, answer.total)), total: formatNumber(answer.total) }) : t('specs.codeUses.buildingFirst'))
    case 'no_graph':
      return say(t(NO_GRAPH_KEYS[answer.reason]))
    case 'unavailable':
      return say(t(UNAVAILABLE_KEYS[answer.reason]), STARTS_AGAIN.has(answer.reason) ? start(t('specs.codeUses.startAgain')) : ASKS_AGAIN.has(answer.reason) ? again : undefined)
  }
}

export interface UsesResultProps {
  snapshot: UsesSnapshot
  pick: UsesPick
  onStart(): void
  onAsk(): void
  /** The heading's level fits the place: `h2` on the page. */
  heading?: 'h2' | 'h3' | 'h4'
  /** How many of the uses the place lists at most. */
  limit?: number
  /** Between what the uses are of and their list: the page's filters. */
  filters?: ReactNode
  /** The list itself: grouped on the page, the nearest ones in a panel. */
  children(answer: CodeUsesAnswered, uses: readonly CodeUse[]): ReactNode
}

/** The answer in a sentence, for a screen reader: the list itself is not read out by itself. */
export function answerInWords({ answer, uses, asking }: UsesSnapshot, limit: number, t: (key: string, values?: Record<string, unknown>) => string): string {
  if (asking) return t('specs.codeUses.asking')
  if (answer?.state !== 'answered') return ''
  if (!answer.target) return answer.matchesTotal > 0 ? t('specs.codeUses.which', { name: answer.name }) : t('specs.codeUses.nothing', { name: answer.name })
  const maybe = answer.maybe.total > 0 ? ` ${t('specs.codeUses.maybeSaid', { count: answer.maybe.total, calls: formatNumber(answer.maybe.total) })}` : ''
  if (answer.total === 0) return t(noneKey(answer)) + maybe
  return t('specs.codeUses.shown', { count: answer.total, shown: formatNumber(Math.min(limit, uses.length)), total: formatNumber(answer.total) }) + maybe
}
/** A field of a class or an entry of a list of values: the code graph links no code to one, so "nothing uses it" would be a guess. */
const isMember = (thing: Pick<CodeUsesThing, 'what'>): boolean => ['field', 'enum_member'].includes(thing.what)
/**
 * Nothing uses it at all, or nothing that the filters leave. Of a table that is said with care: a program may put its SQL
 * together while it runs. Of a field it is not said: the graph does not know.
 */
const noneKey = (answer: CodeUsesAnswered): string => {
  if (answer.inTests > 0 || CODE_USE_KINDS.some((kind) => answer.counts[kind] > 0)) return 'specs.codeUses.noneLeft'
  if (answer.target && isMember(answer.target)) return 'specs.codeUses.noneOfField'
  if (answer.maybe.total > 0) return 'specs.codeUses.noneSure'
  return ['table', 'view'].includes(usedThing(answer.target?.what)) ? 'specs.codeUses.noneOfTable' : 'specs.codeUses.none'
}

export function UsesResult(props: UsesResultProps) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col" aria-busy={props.snapshot.asking}>
      <p role="status" className="sr-only" data-uses-status="">{answerInWords(props.snapshot, props.limit ?? Infinity, t)}</p>
      <Answer {...props} />
    </div>
  )
}

function Answer({ snapshot, pick, onStart, onAsk, heading: Heading = 'h2', limit = Infinity, filters, children }: UsesResultProps) {
  const { t } = useTranslation()
  const { answer, uses, asking, starting, problem } = snapshot
  if (!answer) return problem ? <SpecsProblemNotice problem={problem} onRetry={onAsk} retrying={asking} /> : <SkeletonRows rows={3} label={t('specs.codeUses.asking')} />
  const title = Heading === 'h2' ? 'text-label-lg' : 'text-label-sm'
  const refused = problem && <SpecsProblemNotice problem={problem} />
  if (answer.state !== 'answered')
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <MachineState answer={answer} starting={starting} asking={asking} onStart={onStart} onAsk={onAsk} />
        {refused}
      </div>
    )
  const { target } = answer
  if (!target)
    return (
      <div className="flex min-w-0 flex-col gap-3" data-uses-choose={answer.matchesTotal}>
        {answer.matchesTotal > 0 ? (
          <>
            <Heading className={`${title} font-semibold wrap-anywhere`}>{t('specs.codeUses.which', { name: answer.name })}</Heading>
            <p className="text-label-sm">{t('specs.codeUses.whichHint', { count: answer.matchesTotal, things: formatNumber(answer.matchesTotal) })}</p>
            <Things things={answer.matches} name="matches" pick={pick} />
            {answer.matches.length < answer.matchesTotal && <p className="text-label-sm text-foreground/70">{t('specs.codeUses.whichCut', { shown: formatNumber(answer.matches.length) })}</p>}
          </>
        ) : (
          <>
            <Heading className={`${title} font-semibold wrap-anywhere`}>{t('specs.codeUses.nothing', { name: answer.name })}</Heading>
            <p className="max-w-3xl text-label-sm">{t(answer.similar.length > 0 ? 'specs.codeUses.similar' : 'specs.codeUses.nothingHint')}</p>
            {answer.similar.length > 0 && <Things things={answer.similar} name="similar" pick={pick} />}
          </>
        )}
        <GraphFacts graph={answer.graph} />
      </div>
    )
  const others = answer.matches.filter((thing) => thing.match !== target.match)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-uses-of={target.name} data-uses-total={answer.total}>
      <Heading className={`${title} font-semibold wrap-anywhere`}>
        {answer.column ? t('specs.codeUses.ofColumn', { column: answer.column.name, name: target.name }) : t('specs.codeUses.of', { name: target.name })}
      </Heading>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-label-sm">
        <ThingLine thing={target} />
        {target.file && <span className="min-w-0 font-mono"><FileLink url={target.url} file={target.file} line={target.line}>{target.line ? `${target.file}:${target.line}` : target.file}</FileLink></span>}
      </p>
      <GraphFacts graph={answer.graph} />
      {answer.column && (
        <Notice tone="info">
          <span data-uses-by-name={answer.column.name}>{t('specs.codeUses.byName', { column: answer.column.name, name: target.name })}</span>{' '}
          {answer.column.without > 0 && t('specs.codeUses.byNameWithout', { count: answer.column.without, uses: formatNumber(answer.column.without), column: answer.column.name })}
          {answer.column.cut && <> {t('specs.codeUses.byNameCut')}</>}
        </Notice>
      )}
      {others.length > 0 && (
        <details className="min-w-0 text-label-sm" data-uses-others={others.length}>
          <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.codeUses.others', { count: answer.matchesTotal - 1, things: formatNumber(answer.matchesTotal - 1), name: answer.name })}</summary>
          <div className="pt-2"><Things things={others} name="others" pick={pick} /></div>
        </details>
      )}
      {filters}
      <p className="text-label-sm font-medium outline-none" tabIndex={-1} data-uses-shown={Math.min(limit, uses.length)}>
        {answer.total === 0
          ? t(noneKey(answer))
          : t('specs.codeUses.shown', { count: answer.total, shown: formatNumber(Math.min(limit, uses.length)), total: formatNumber(answer.total) })}
        {answer.more && <span className="font-normal"> {t('specs.codeUses.more', { max: formatNumber(CODE_USES_LIMITS.maxUses) })}</span>}
      </p>
      {children(answer, uses)}
      <MaybeUses maybe={answer.maybe} name={target.name} limit={limit} heading={Heading === 'h2' ? 'h3' : Heading === 'h3' ? 'h4' : 'h5'} />
      {refused}
    </div>
  )
}
