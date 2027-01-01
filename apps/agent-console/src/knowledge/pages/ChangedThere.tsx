/**
 * What somebody has changed of ours in the Neo4j of the company (KNW-4, docs/agents/knowledge-facts.md, "What is changed over there"): a person puts it back as it stands here, or
 * takes it over. Nodes of the company are never among them.
 */
import { useId, useRef, useState } from 'react'
import type { Client } from '../../api/client.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { LinkButton } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { factsPath } from '../address.ts'
import type { FactsView } from '../facts.ts'
import { type Difference, differenceText, valueName, valuesBeside } from '../graph.ts'
import { type Act, useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { BackToFacts, useFacts } from './fact-parts.tsx'

type Known = { differences: readonly Difference[]; next: string | null; hidden: number }
type Does = 'take_over' | 'put_back'
const isSame = (a: Pick<Difference, 'what' | 'id'>, b: Pick<Difference, 'what' | 'id'>): boolean => a.what === b.what && a.id === b.id

/** Somebody else can have decided some of them meanwhile: what the answer counts was done now. */
function useDecide(client: Client, params: { area: string; base: string }, act: Act<Known>, onDone?: () => void) {
  const { t } = useTexts()
  return (those: readonly Difference[], does: Does): void => {
    let settled = those.length
    void act.run(async () => ({ settled } = await client('knowledge_facts.settle_differences', { params, body: { those: those.map(({ what, id, kind }) => ({ what, id, kind })), does } })), {
      isDone: ({ differences }) => !differences.some((one) => those.some((other) => isSame(one, other))),
      get said() {
        return t(does === 'put_back' ? 'bases.graph.changed.back.said' : 'bases.graph.changed.over.said', { count: settled })
      },
      onDone,
    })
  }
}

const useDifferences = (area: string, base: string, after: string): Shown<Known> => useAnswer('knowledge_facts.differences', { params: { area, base }, query: after === '' ? {} : { after } })

interface NewestProps {
  area: string
  base: string
  view: FactsView
  /** All of them, also those whose documents this person may not see. */
  count: number
  onDecided(): Promise<void>
}

/** Whether there has been one since the page is open: `NewestDifference` stays then, and tells what became of it. */
export function useHasChanged(count: number): boolean {
  const has = useRef(false)
  has.current ||= count > 0
  return has.current
}

/** One of them is decided where it is told. For several there is a page. */
export function NewestDifference({ area, base, view, count, onDecided }: NewestProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const known = useDifferences(area, base, '')
  const act = useAct(known)
  const decide = useDecide(client, { area, base }, act, () => void onDecided())
  const [one] = known.data?.differences ?? []
  // the page can know that none is left before this part knows what became of its button. It says that first, also to whoever does not see the page
  const isOpen = act.isBusy || (act.trouble !== null && act.refused === null)
  if (count === 0 && !isOpen) return <p>{t('bases.graph.changed.none')}</p>
  if (count > 1 || !one) {
    return (
      <>
        <p>{t('bases.graph.changed.count', { count, number: new Intl.NumberFormat(language).format(count) })}</p>
        {known.data && known.data.differences.length === 0 ? (
          <p className="text-secondary">{t('bases.graph.changed.hidden', { count })}</p>
        ) : (
          <LinkButton to={factsPath(area, base, 'changes')} aria-label={t('bases.graph.changed.look.named')}>
            {t('bases.graph.changed.look')}
          </LinkButton>
        )}
      </>
    )
  }
  return (
    <>
      <p data-difference={one.kind}>{differenceText(texts, view, one)}</p>
      <Decide view={view} one={one} act={act} decide={decide} />
      {act.trouble}
    </>
  )
}

function Decide({ view, one, act, decide }: { view: FactsView; one: Difference; act: Act<Known>; decide(those: readonly Difference[], does: Does): void }) {
  const { t } = useTexts()
  if (!view.may.decide) return null
  const isHeld = one.kind === 'held'
  return (
    <div className="flex flex-wrap gap-2">
      <Button disabled={act.isBusy} onClick={() => decide([one], 'put_back')}>
        {t(isHeld ? 'bases.graph.changed.again' : 'bases.graph.changed.back')}
      </Button>
      {one.mayTakeOver && (
        <Button disabled={act.isBusy} onClick={() => decide([one], 'take_over')}>
          {t(isHeld ? 'bases.graph.changed.give' : 'bases.graph.changed.over')}
        </Button>
      )}
    </div>
  )
}

/** All of them, the oldest first. */
export function ChangedThere({ area: { id: area }, base }: OfBase) {
  const { t, language } = useTexts()
  const texts = { t, language }
  const { address, client } = useConsole()
  usePlace()
  const id = useId()
  const after = address.query().get('after') ?? ''
  const { data: view } = useFacts(area, base.id)
  const known = useDifferences(area, base.id, after)
  const act = useAct(known)
  const { data } = known
  const go = (next: string): void => address.go(factsPath(area, base.id, 'changes', { after: next }))
  const decide = useDecide(client, { area, base: base.id }, act, () => {
    // the page behind the last one of a list is empty
    if (after !== '') go('')
  })
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const keyOf = ({ what, id }: Difference): string => `${what} ${id}`
  // whoever has joined something of theirs to a node of ours decides about it by itself
  const open = (data?.differences ?? []).filter(({ kind }) => kind !== 'held')
  const chosen = open.filter((one) => !out.has(keyOf(one)))
  const mayTake = chosen.length > 0 && chosen.every(({ mayTakeOver }) => mayTakeOver)
  return (
    <section aria-labelledby={id} className="max-w-3xl">
      <BackToFacts area={area} base={base.id} />
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.graph.changed')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.graph.changed.about')}</p>
      <KnownPart known={known} isSecond>
        {data && view && (
          <>
            {data.differences.length === 0 && <p className="text-label text-secondary">{nothingOn(t, after, t('bases.graph.changed.none'))}</p>}
            {act.trouble && <div className="mb-3">{act.trouble}</div>}
            {view.may.decide && open.length > 1 && (
              <div role="group" aria-label={t('bases.graph.changed.chosen')} className="mb-3 flex flex-wrap items-center gap-2">
                <Button look="main" disabled={act.isBusy || chosen.length === 0} onClick={() => decide(chosen, 'put_back')}>
                  {t('bases.graph.changed.back.count', { count: chosen.length })}
                </Button>
                {mayTake && (
                  <Button disabled={act.isBusy} onClick={() => decide(chosen, 'take_over')}>
                    {t('bases.graph.changed.over.count', { count: chosen.length })}
                  </Button>
                )}
              </div>
            )}
            <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
              {data.differences.map((one) => (
                <li key={keyOf(one)} data-difference={one.kind} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-label">
                  <div className="flex min-w-0 flex-1 basis-64 items-start gap-2">
                    {view.may.decide && open.length > 1 && one.kind !== 'held' && (
                      <input
                        type="checkbox"
                        aria-label={differenceText(texts, view, one)}
                        className="mt-0.5 size-4 shrink-0"
                        checked={!out.has(keyOf(one))}
                        onChange={({ target }) => setOut((before) => { const next = new Set(before); if (target.checked) next.delete(keyOf(one)); else next.add(keyOf(one)); return next })}
                      />
                    )}
                    <div className="min-w-0 space-y-1">
                      <p className="wrap-anywhere">{differenceText(texts, view, one)}</p>
                      {one.fact && (
                        <p dir="auto" className="text-secondary wrap-anywhere">
                          {t('bases.quoted', { name: visible(one.fact.words) })}
                        </p>
                      )}
                      {one.kind === 'changed' && valuesBeside(one).length > 0 && (
                        <ul className="text-secondary">
                          {valuesBeside(one).map(({ name, there }) => (
                            <li key={name} className="wrap-anywhere">
                              {there === null ? t('bases.graph.changed.value.gone', { value: valueName(t, name) }) : t('bases.graph.changed.value.now', { value: valueName(t, name), there: visible(there) })}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="text-secondary">
                        {t('bases.graph.changed.seen', { at: momentIn(language, Date.parse(one.seenAt), base.timeZone) })}
                        {!one.mayTakeOver && one.kind !== 'held' && ` · ${t('bases.graph.changed.only.back')}`}
                      </p>
                    </div>
                  </div>
                  <Decide view={view} one={one} act={act} decide={decide} />
                </li>
              ))}
            </ul>
            {data.hidden > 0 && <p className="mt-3 text-label text-secondary">{t('bases.graph.changed.hidden', { count: data.hidden })}</p>}
            <ListPages label={t('bases.facts.pages')} back={after === '' ? null : { text: t('bases.facts.first'), go: () => go('') }} on={data.next === null ? null : { text: t('bases.facts.next'), go: () => go(data.next!) }} />
          </>
        )}
      </KnownPart>
    </section>
  )
}
