/**
 * Where the facts of a knowledge base lie (KNW-4, docs/agents/knowledge-facts.md, "In a Neo4j of your own"): here, or in a Neo4j of the company, too. An
 * administrator says it, because the database shows every fact to whoever may read in it. Everybody else sees which one it is and what was changed there.
 */
import { type ReactNode, useId, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { momentIn } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { factsPath } from '../address.ts'
import type { FactsView } from '../facts.ts'
import { aboutOf, type GraphNow, PREFIX, readsText, stateText } from '../graph.ts'
import type { OneBase } from '../words.ts'
import { NewestDifference, useHasChanged } from './ChangedThere.tsx'
import { mayMoveFacts } from './fact-parts.tsx'
import { MoveFacts } from './MoveFacts.tsx'
import { Refused } from './Refused.tsx'

const [WHILE_IT_MOVES_MS, USUAL_MS] = [3_000, 30_000]
const isMoving = (state: string | undefined): boolean => state !== undefined && ['begins', 'fills', 'goes'].includes(state)

interface WhereProps {
  area: AreaOfMe
  base: OneBase
  me: string
  view: FactsView
  /** Something was decided, or lies elsewhere now. */
  refresh(): Promise<void>
}
export function WhereFactsLie(props: WhereProps) {
  if (mayMoveFacts(props.area.roles)) return <ForAdministrator {...props} />
  return <ForOthers {...props} />
}

function Card({ pill, children }: { pill?: ReactNode; children: ReactNode }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} data-where-facts="" className="space-y-3 rounded-lg border bg-paper p-4 text-label">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="font-semibold">
          {t('bases.graph.title')}
        </h2>
        {pill}
      </div>
      {children}
    </section>
  )
}

/** What stands in a line of the card. */
function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2.5 first:pt-0 last:pb-0">
      <dt className="text-secondary wrap-anywhere">{name}</dt>
      <dd className="min-w-0 space-y-2 wrap-anywhere">{children}</dd>
    </div>
  )
}

function ForOthers({ area, base, view, refresh }: WhereProps) {
  const texts = useTexts()
  const { t } = texts
  const { graph, theirs } = view
  const hasChanged = useHasChanged(graph?.differences ?? 0)
  return (
    <Card pill={graph && <Pill tone={graph.differences > 0 ? 'info' : graph.state === 'ready' ? 'good' : 'none'}>{t(graph.differences > 0 ? 'bases.graph.state.changed' : graph.state === 'ready' ? 'bases.graph.state.ready' : graph.state === 'classed' ? 'bases.graph.state.classed' : 'bases.graph.state.moves')}</Pill>}>
      <dl className="divide-y divide-subtle">
        {graph && <Line name={t('bases.graph.ours')}>{t(graph.state === 'goes' ? 'bases.graph.goes' : graph.state === 'classed' ? 'bases.graph.classed' : 'bases.graph.lies', { title: graph.title })}</Line>}
        {theirs && <Line name={t('bases.graph.theirs')}>{theirs.kinds.map(({ title }) => visible(title)).join(', ')}</Line>}
        {graph && hasChanged && (
          <Line name={t('bases.graph.changed')}>
            <NewestDifference area={area.id} base={base.id} view={view} count={graph.differences} onDecided={refresh} />
          </Line>
        )}
      </dl>
    </Card>
  )
}

function ForAdministrator({ area, base, me, view, refresh }: WhereProps) {
  const { t, language } = useTexts()
  const params = { area: area.id, base: base.id }
  const known = useAnswer('knowledge_facts.graph', { params }, { every: (last) => (isMoving(last?.state?.state) ? WHILE_IT_MOVES_MS : USUAL_MS) })
  const { proposals } = useSettings(area, { id: me }, () => {})
  const { data: now } = known
  const its = now?.now ? aboutOf({ more: now.now.settings }) : { keeps: null, reads: null }
  const lies = its.keeps !== null || (now?.state ?? null) !== null
  const [chosen, setChosen] = useState<'here' | 'there' | null>(null)
  const waitsText = useId()
  const hasChanged = useHasChanged(now?.state?.differences ?? 0)
  if (!now) return <MayCome known={known} />
  const { state } = now
  const waits = proposals.find(({ name }) => name === `connections.${now.connection}`)
  const isClosed = now.whyNot !== null || now.now?.from === 'file'
  const is = lies ? 'there' : 'here'
  const shown = chosen ?? is
  const again = (): void => {
    setChosen(null)
    void known.refresh()
    void refresh()
  }
  const size = (count: number): string => new Intl.NumberFormat(language).format(count)
  const said = state && stateText({ t, language }, state)
  const reads = readsText({ t, language }, its.reads)
  const move = (what: 'facts' | 'all') => <MoveFacts area={area.id} base={base.id} me={me} now={now} waits={waits} waitsText={waitsText} at={known.heardAt} refresh={again} what={what} />
  return (
    <Card pill={said ? <Pill tone={said.tone}>{said.text}</Pill> : its.reads && now.now?.lastTest && <Pill tone={now.now.lastTest.ok ? 'good' : 'bad'}>{t(now.now.lastTest.ok ? 'bases.graph.state.ready' : 'bases.graph.state.problem')}</Pill>}>
      {waits && (
        <div id={waitsText}>
          <Notice title={t('changes.waits')}>
            <Link to={areaPath(area.id, 'changes')} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
              {t('bases.graph.waits.look')}
            </Link>
          </Notice>
        </div>
      )}
      {isClosed ? (
        <p>{t(lies ? 'bases.graph.file.there' : 'bases.graph.file.here', { title: now.title })}</p>
      ) : (
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <Segments<'here' | 'there'> label={t('bases.graph.title')} field="where" options={[{ id: 'here', name: t('bases.graph.segment.here') }, { id: 'there', name: t('bases.graph.segment.there', { title: now.title }) }]} chosen={shown} onChoose={setChosen} />
          {shown === 'there' && its.keeps && state?.state !== 'goes' && <Prefix key={its.keeps.prefix} area={area.id} base={base.id} me={me} now={now} prefix={its.keeps.prefix} isOff={waits ? waitsText : null} at={known.heardAt} refresh={again} />}
        </div>
      )}
      {shown !== is && shown === 'there' && (
        <div className="space-y-3">
          <p>{t('bases.graph.move.there')}</p>
          <Notice>{t('bases.graph.everybody')}</Notice>
          <LinkButton look="main" to={factsPath(area.id, base.id, 'graph', { facts: 'there' })}>
            {t(now.now ? 'bases.graph.move.go' : 'bases.graph.connect', { title: now.title })}
          </LinkButton>
        </div>
      )}
      {shown !== is && shown === 'here' && <p>{t('bases.graph.move.here')}</p>}
      {state?.problem && (
        <Notice kind="bad" title={t('bases.graph.problem')}>
          <p lang="en" className="wrap-anywhere">
            {visible(state.problem)}
          </p>
          <p>{t('bases.graph.problem.meanwhile')}</p>
        </Notice>
      )}
      {(shown === is || shown === 'here') && (
        <dl className="divide-y divide-subtle">
          {state && (
            <Line name={t('bases.graph.ours')}>
              <p>{t('bases.graph.size', { facts: t('bases.facts.count', { count: state.facts, number: size(state.facts) }), nodes: t('bases.graph.nodes', { count: state.things, number: size(state.things) }) })}</p>
              {state.state !== 'goes' && state.state !== 'ready' && state.wanted > 0 && <p className="text-secondary">{t('bases.graph.size.wanted', { count: state.wanted, number: size(state.wanted) })}</p>}
              {state.state === 'ready' && state.waiting > 0 && <p className="text-secondary">{t('bases.graph.size.waiting', { count: state.waiting, number: size(state.waiting) })}</p>}
              {state.state === 'empty' && <p className="text-secondary">{t('bases.graph.size.empty')}</p>}
              {state.comparedAt !== null && <p className="text-secondary">{t('bases.graph.compared', { at: momentIn(language, Date.parse(state.comparedAt), base.timeZone) })}</p>}
            </Line>
          )}
          {!state && <Line name={t('bases.graph.ours')}>{t('bases.graph.only.here')}</Line>}
          <Line name={t('bases.graph.theirs')}>
            <p>{reads ?? t('bases.graph.theirs.none')}</p>
            {!isClosed && state?.state !== 'goes' && (
              <LinkButton to={factsPath(area.id, base.id, 'graph')} aria-label={t('bases.graph.choose.named')}>
                {t('bases.graph.choose')}
              </LinkButton>
            )}
          </Line>
          {state && state.state !== 'goes' && state.state !== 'classed' && <Line name={t('bases.graph.changed')}>{!hasChanged ? <p>{t('bases.graph.changed.none')}</p> : <NewestDifference area={area.id} base={base.id} view={view} count={state.differences} onDecided={async () => again()} />}</Line>}
        </dl>
      )}
      {lies && !isClosed && state?.state !== 'goes' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {move('facts')}
          <p className="min-w-0 flex-1 basis-32 text-secondary">{t('bases.graph.meanwhile')}</p>
        </div>
      )}
      {state?.state === 'goes' && <p>{t('bases.graph.goes.more')}</p>}
      {state?.state === 'classed' && <p>{t('bases.graph.classed.more')}</p>}
    </Card>
  )
}

/** With what our labels begin over there. Another one is written there in one step, and questions are answered here meanwhile. */
function Prefix({ area, base, me, now, prefix, isOff, at, refresh }: { area: string; base: string; me: string; now: GraphNow; prefix: string; isOff: string | null; at: number | null; refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [written, setWritten] = useState(prefix)
  const saw = useSaw(now.now?.change ?? null)
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const next = written.trim()
  const isWrong = !PREFIX.test(next)
  const { base: _, keeps, ...settings } = now.now!.settings as Record<string, unknown>
  return (
    <div ref={box} className="min-w-0 flex-1 basis-40 space-y-2">
      <div className="flex items-center gap-2">
        <input
          id={id}
          value={written}
          maxLength={20}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="done"
          aria-invalid={isWrong}
          aria-describedby={isWrong ? `${id}-wrong` : undefined}
          onChange={(event) => setWritten(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && box.current?.querySelector('button')?.click()}
          className={`${FIELD} max-w-28`}
        />
        <label htmlFor={id} className="min-w-0 text-secondary">
          {t('bases.graph.prefix.before')}
        </label>
      </div>
      {isWrong && (
        <p id={`${id}-wrong`} className="font-medium text-destructive">
          {t('bases.graph.problem.prefix')}
        </p>
      )}
      {next !== prefix && !isWrong && (
        <ReasonDialog
          label={t('bases.graph.prefix.change')}
          offBecause={isOff}
          title={t('bases.graph.prefix.title', { before: prefix, now: next })}
          confirm={t('bases.graph.prefix.change')}
          confirmLook="main"
          reasonLabel={t('changes.reason')}
          onOpen={saw.open}
          send={(reason) => saw.send((replaces) => client('knowledge_facts.save_graph', { params: { area, base }, body: { settings: { ...settings, keeps: { ...(keeps as object), prefix: next } }, secret: null, replaces, reason } }, { timeoutMs: 90_000 }))}
          failed={(failure) => (failure.error?.reason === 'test_failed' ? <Notice kind="bad" title={t('bases.graph.refused.test')}><p lang="en">{visible(failure.error.message)}</p></Notice> : <Refused failure={failure} />)}
          refresh={refresh}
          at={at}
          hasArrived={() => prefix === next}
          said={() => t('bases.graph.prefix.said')}
          onDone={refresh}
          goesAway
        >
          <p className="text-label">{t('bases.graph.prefix.more')}</p>
        </ReasonDialog>
      )}
    </div>
  )
}
