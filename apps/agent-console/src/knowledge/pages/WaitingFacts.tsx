/** The facts that wait for a person (KBS-9), in groups of one document each: the words beside each fact, and one press for all that somebody has looked at. */
import { useEffect, useId, useState } from 'react'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { useKeptBar } from '../../ui/use-kept-bar.ts'
import { factsPath } from '../address.ts'
import type { FactsView } from '../facts.ts'
import { makerName, type OneBase } from '../words.ts'
import { useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { BackToFacts, FactSourceLink, Sentence, useFacts } from './fact-parts.tsx'

const ON_A_PAGE = 50

export function WaitingFacts({ area, base }: OfBase) {
  const { address } = useConsole()
  usePlace()
  const { data: view } = useFacts(area.id, base.id)
  const document = address.query().get('document')
  if (document === null) return <Groups area={area.id} base={base} view={view} />
  return view ? <OfDocument key={document} area={area.id} base={base} view={view} document={document} /> : <Waiting />
}

function Groups({ area, base, view }: { area: string; base: OneBase; view: FactsView | undefined }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const id = useId()
  const after = address.query().get('after') ?? ''
  const known = useAnswer('knowledge_facts.waiting', { params: { area, base: base.id }, query: { limit: ON_A_PAGE, ...(after !== '' && { after }) } })
  const { data } = known
  const go = (next: string): void => address.go(factsPath(area, base.id, 'waiting', { after: next }))
  const nameOf = (source: string | null): string | null => view?.sources.find((one) => one.id === source)?.title ?? null
  return (
    <section aria-labelledby={id} className="max-w-3xl">
      <BackToFacts area={area} base={base.id} />
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.facts.waiting')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.facts.waiting.about')}</p>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {data.documents.length === 0 && <p className="text-label text-secondary">{nothingOn(t, after, t('bases.facts.waiting.none'))}</p>}
            <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
              {data.documents.map(({ document, title, source, count }) => (
                <li key={document} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-label">
                  <Link to={factsPath(area, base.id, 'waiting', { document })} className="inline-flex min-h-8 min-w-0 flex-1 basis-56 items-center font-medium underline underline-offset-2 wrap-anywhere pointer-coarse:min-h-11">
                    <bdi className="min-w-0">{visible(title)}</bdi>
                  </Link>
                  <p className="text-secondary wrap-anywhere">
                    {[nameOf(source), t('bases.facts.wait', { count, number: new Intl.NumberFormat(language).format(count) })].filter(Boolean).join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
            <ListPages label={t('bases.facts.pages')} back={after === '' ? null : { text: t('bases.facts.first'), go: () => go('') }} on={data.next === null ? null : { text: t('bases.facts.next'), go: () => go(data.next!) }} />
          </>
        )}
      </KnownPart>
    </section>
  )
}

const STATES = ['draft', 'approved', 'refused', 'gone'] as const
type State = (typeof STATES)[number]
/** What a person can say. `draft`: it waits again. */
type Said = Exclude<State, 'gone'>
interface Decided {
  facts: string[]
  was: Said
  is: Said
  changed: number
}

/** What one document says, in its order. */
function OfDocument({ area, base, view, document }: { area: string; base: OneBase; view: FactsView; document: string }) {
  const texts = useTexts()
  const bar = useKeptBar()
  const { t, language } = texts
  const { client, address } = useConsole()
  const id = useId()
  const asked = address.query()
  const state: State = STATES.find((one) => one === asked.get('state')) ?? 'draft'
  const after = asked.get('after') ?? ''
  const params = { area, base: base.id }
  const known = useAnswer('knowledge_facts.of_document', { params: { ...params, document }, query: { state, limit: ON_A_PAGE, ...(after !== '' && { after }) } })
  const act = useAct(known)
  const { data } = known
  // whoever has looked at a page approves it with one press, so each one is chosen until somebody takes it out
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const [last, setLast] = useState<Decided | null>(null)
  useEffect(() => setOut(new Set()), [state, after])
  const facts = data?.facts ?? []
  const chosen = facts.filter((fact) => !out.has(fact.id)).map((fact) => fact.id)
  const title = facts[0]?.document.title
  const go = (next: { state?: State; after?: string }): void => address.go(factsPath(area, base.id, 'waiting', { document, state: (next.state ?? state) === 'draft' ? '' : (next.state ?? state), after: next.after ?? '' }))
  const decide = (which: string[], was: Said, is: Said, isUndo = false): void => {
    let changed = which.length
    void act.run(async () => ({ changed } = await client('knowledge_facts.decide', { params, body: { facts: which, was, is } })), {
      // they leave the list that is shown, or come back into it
      isDone: ({ facts: now }) => now.some((fact) => which.includes(fact.id)) === (is === state),
      get said() {
        return isUndo || is === 'draft' ? t('bases.facts.undone') : t(`bases.facts.decided.${is}`, { count: changed })
      },
      onDone() {
        setLast(isUndo ? null : { facts: which, was, is, changed })
        // the rest of the page is chosen again
        setOut(new Set())
        // the page behind the last one of a list is empty
        if (after !== '' && which.length === facts.length) go({ after: '' })
      },
    })
  }
  return (
    <section aria-labelledby={id} className="max-w-3xl">
      <BackToFacts area={area} base={base.id}>
        <Link to={factsPath(area, base.id, 'waiting')} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
          {t('bases.facts.waiting')}
        </Link>
      </BackToFacts>
      <h2 id={id} className="mb-2 text-label-lg font-semibold wrap-anywhere">
        {title === undefined ? t('bases.facts.ofDocument') : t('bases.facts.ofDocument.title', { title: visible(title) })}
      </h2>
      <div role="group" aria-label={t('bases.facts.which')} className="mb-4 flex flex-wrap gap-2">
        {STATES.map((one) => (
          <Button key={one} aria-pressed={one === state} onClick={() => go({ state: one })} className="aria-pressed:border-accent aria-pressed:bg-fill-selected">
            {t(`bases.facts.state.${one}`)}
          </Button>
        ))}
      </div>
      {/* a list that never had them cannot say whether they were taken back */}
      {last && last.is !== 'draft' && (state === last.was || state === last.is) && (
        <div className="mb-3">
          <Notice kind="good">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>
                {t(`bases.facts.decided.${last.is}`, { count: last.changed })} {last.changed < last.facts.length && t('bases.facts.decided.others', { count: last.facts.length - last.changed })}
              </p>
              {/* what others have decided is theirs */}
              {last.changed === last.facts.length && (
                <Button disabled={act.isBusy} onClick={() => decide(last.facts, last.is, last.was, true)}>
                  {t('bases.facts.undo')}
                </Button>
              )}
            </div>
          </Notice>
        </div>
      )}
      {act.trouble && <div className="mb-3">{act.trouble}</div>}
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {facts.length === 0 && <p className="text-label text-secondary">{nothingOn(t, after, t(state === 'draft' ? 'bases.facts.ofDocument.done' : 'bases.facts.ofDocument.none'))}</p>}
            <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
              {facts.map((fact) => (
                <li key={fact.id} data-fact={fact.id} className="flex items-start gap-3 px-4 py-3 text-label">
                  {state === 'draft' && view.may.decide && (
                    <label className="-m-2 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center pointer-coarse:size-11">
                      <input
                        type="checkbox"
                        className="size-4"
                        aria-labelledby={`${id}-${fact.id}`}
                        checked={!out.has(fact.id)}
                        onChange={({ target }) => {
                          const next = new Set(out)
                          if (target.checked) next.delete(fact.id)
                          else next.add(fact.id)
                          setOut(next)
                        }}
                      />
                    </label>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <p id={`${id}-${fact.id}`} className="font-medium wrap-anywhere">
                      <Sentence map={view} fact={fact} /> {fact.contradicts && <Pill tone="bad">{t('bases.facts.contradicts')}</Pill>}
                    </p>
                    <p dir="auto" className="text-secondary wrap-anywhere">
                      {t('bases.quoted', { name: visible(fact.words) })}
                    </p>
                    <p className="wrap-anywhere">
                      <FactSourceLink area={area} base={base} version={view.version} fact={fact} />
                      {fact.decided && (
                        <span className="text-secondary">
                          {' · '}
                          {t(fact.decided.byRule ? 'bases.facts.byRule' : state === 'refused' ? 'bases.facts.refusedBy' : 'bases.facts.byPerson', { name: makerName(texts, fact.decided.by) })}
                        </span>
                      )}
                    </p>
                  </div>
                  {(state === 'approved' || state === 'refused') && view.may.decide && (
                    <Button disabled={act.isBusy} aria-describedby={`${id}-${fact.id}`} onClick={() => decide([fact.id], state, state === 'approved' ? 'refused' : 'approved')}>
                      {t(state === 'approved' ? 'bases.facts.takeOut' : 'bases.facts.approve.one')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {state === 'draft' && facts.length > 0 && view.may.decide && (
              <div ref={bar} data-kept-bar role="group" aria-label={t('bases.facts.chosen')} className="mt-3 flex sm:sticky sm:bottom-0 flex-wrap items-center gap-3 rounded-lg border bg-paper px-4 py-3">
                <Button look="main" disabled={act.isBusy || chosen.length === 0} onClick={() => decide(chosen, 'draft', 'approved')}>
                  {t('bases.facts.approve', { count: chosen.length })}
                </Button>
                <Button disabled={act.isBusy || chosen.length === 0} onClick={() => decide(chosen, 'draft', 'refused')}>
                  {t('bases.facts.refuse', { count: chosen.length })}
                </Button>
                <Button onClick={() => setOut(chosen.length === 0 ? new Set() : new Set(facts.map((fact) => fact.id)))}>{t(chosen.length === 0 ? 'bases.facts.choose.all' : 'bases.facts.choose.none')}</Button>
              </div>
            )}
            {!view.may.decide && state === 'draft' && facts.length > 0 && <p className="mt-3 text-label text-secondary">{t('bases.facts.waiting.notYours')}</p>}
            <ListPages label={t('bases.facts.pages')} back={after === '' ? null : { text: t('bases.facts.first'), go: () => go({ after: '' }) }} on={data.next === null ? null : { text: t('bases.facts.next.number', { number: new Intl.NumberFormat(language).format(ON_A_PAGE) }), go: () => go({ after: data.next! }) }} />
          </>
        )}
      </KnownPart>
    </section>
  )
}
