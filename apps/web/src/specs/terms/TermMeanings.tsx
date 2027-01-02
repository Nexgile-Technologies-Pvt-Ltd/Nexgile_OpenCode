/**
 * "Words your documents define" in the Terms tab (DSI-4 steps 2 and 6): the words of the Terminology sections of the
 * project's documents, each with every meaning side by side and the documents that say it, those with more than one
 * meaning first. **Use this meaning** puts the word on the project's list with that meaning; the documents stay as
 * they are, and one that says something else gets a hint from the checks.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, SpecTerm, SpecTermMeanings, SpecTermWord } from '@nexgile/platform-client'
import { meaningKey } from '@nexgile/spec-model/terms'
import { SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useKeptOpen } from '../../shell/kept-place'
import { documentPath } from '../agent/chat/answer-changes'
import { standardOf } from '../checks/id-style'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { decisionOf, type TermProblem } from './terms-model'

export interface TermMeaningsProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** The project's list, with the organisation's: what each word is compared with. */
  items: readonly SpecTerm[]
  editable: boolean
  busy: boolean
  /** Read again when this changes (a term was saved). */
  refresh: number
  onDecide(decision: ReturnType<typeof decisionOf>): Promise<TermProblem | null>
}

/** Words that need no decision, shown at first; the rest behind a button. */
const SETTLED_SHOWN = 5

export function TermMeanings({ org, project, client, items, editable, busy, refresh, onDecide }: TermMeaningsProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: SpecTermMeanings } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [problem, setProblem] = useState<{ word: string; problem: TermProblem } | null>(null)
  const [all, setAll] = useKeptOpen('term-meanings')
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const value = await client.call('specs.terms.meanings', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine === round.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === round.current) setState((before) => (before.status === 'ready' ? before : { status: 'error', error }))
    }
  }, [client, org.orgId, project.id])
  useEffect(() => {
    void load()
  }, [load, refresh])

  const decide = async (word: SpecTermWord, meaning: string) => {
    setProblem(null)
    const { language } = await standardOf(org.orgId, project.id, client)
    const refusal = await onDecide(decisionOf(word, meaning, items, language))
    if (refusal) setProblem({ word: word.word, problem: refusal })
  }

  const words = state.status === 'ready' ? state.value.items : []
  const open = words.filter((word) => word.differs)
  const settled = words.filter((word) => !word.differs)
  const shown = [...open, ...(all ? settled : settled.slice(0, SETTLED_SHOWN))]
  return (
    <section aria-labelledby="term-meanings-heading" className="flex min-w-0 flex-col gap-3" data-term-meanings={state.status}>
      <header className="flex min-w-0 flex-col gap-1">
        <h3 id="term-meanings-heading" className="text-label font-semibold">{t('specs.terms.meanings.title')}</h3>
        <p className="text-label-sm text-muted-foreground">{t('specs.terms.meanings.intro')}</p>
      </header>
      {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.terms.meanings.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />}
      {state.status === 'ready' && (
        <>
          <p className="text-label-sm" role="status" data-term-meanings-open={open.length}>
            {words.length === 0 ? t('specs.terms.meanings.none') : open.length > 0 ? t('specs.terms.meanings.toDecide', { count: open.length }) : t('specs.terms.meanings.settled')}
          </p>
          {shown.length > 0 && (
            <ul className="flex min-w-0 flex-col gap-3">
              {shown.map((word) => (
                <li key={word.word} className="min-w-0 rounded-xl border border-border p-4" data-term-word={word.word} data-term-word-differs={word.differs}>
                  <h4 className="mb-2 flex flex-wrap items-baseline gap-2 text-label-sm font-semibold">
                    <span className="min-w-0 wrap-anywhere" dir="auto">{word.word}</span>
                    {word.differs && <span className="rounded bg-info/10 px-1.5 text-label-sm font-normal">{t('specs.terms.meanings.differs')}</span>}
                  </h4>
                  <MeaningsOfWord word={word} listed={items.find((item) => item.id === word.termId) ?? null} org={org} project={project} editable={editable} busy={busy} onUse={(meaning) => void decide(word, meaning)} />
                  {problem?.word === word.word && <div className="mt-3"><SpecsProblemNotice problem={problem.problem} /></div>}
                </li>
              ))}
            </ul>
          )}
          {!all && settled.length > SETTLED_SHOWN && (
            <SecondaryButton className="w-fit" onClick={() => setAll(true)} data-term-meanings-all="">{t('specs.terms.meanings.showAll', { count: settled.length - SETTLED_SHOWN })}</SecondaryButton>
          )}
          {(state.value.moreDocuments || state.value.omitted > 0) && <p className="text-label-sm text-foreground/70">{t('specs.terms.meanings.partial', { documents: state.value.documents })}</p>}
        </>
      )}
    </section>
  )
}

function MeaningsOfWord({ word, listed, org, project, editable, busy, onUse }: { word: SpecTermWord; listed: SpecTerm | null; org: CurrentOrg; project: SpecProjectDetail; editable: boolean; busy: boolean; onUse(meaning: string): void }) {
  const { t } = useTranslation()
  const place = { orgSlug: org.slug, projectKey: project.key }
  const list = listed?.meaning ? meaningKey(listed.meaning) : null
  // the list's own meaning is a column of its own when no document says it
  const alone = list !== null && !word.meanings.some((meaning) => meaningKey(meaning.meaning) === list)
  const agreed = listed?.state === 'agreed'
  return (
    <div className="grid min-w-0 gap-3 @2xl:grid-cols-2">
      {alone && (
        <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-accent-tint p-3" data-term-meaning="list">
          <p className="text-label-sm font-medium text-accent">{t(agreed ? 'specs.terms.meanings.onList' : 'specs.terms.meanings.proposedOnList')}</p>
          <p className="text-label-sm whitespace-pre-line wrap-anywhere" dir="auto">{listed!.meaning}</p>
        </div>
      )}
      {word.meanings.map((meaning) => {
        const used = list !== null && meaningKey(meaning.meaning) === list
        return (
          <div key={meaning.meaning} className={`flex min-w-0 flex-col items-start gap-1.5 rounded-lg p-3 ${used ? 'bg-accent-tint' : 'bg-sunken'}`} data-term-meaning={used ? 'list' : 'document'}>
            {used && <p className="text-label-sm font-medium text-accent">{t(agreed ? 'specs.terms.meanings.onList' : 'specs.terms.meanings.proposedOnList')}</p>}
            <p className="text-label-sm wrap-anywhere" dir="auto">{meaning.meaning}</p>
            <ul className="flex min-w-0 flex-col gap-0.5 text-label-sm" aria-label={t('specs.terms.meanings.saidIn')}>
              {meaning.documents.map((document) => {
                const href = documentPath(document, place)
                const name = document.specTitle ? `${document.specTitle} › ${document.title}` : document.title
                return <li key={document.documentId} className="min-w-0 wrap-anywhere">{href ? <ShellLink href={href}>{name}</ShellLink> : name}</li>
              })}
              {meaning.moreDocuments > 0 && <li className="text-foreground/70">{t('specs.terms.meanings.moreDocuments', { count: meaning.moreDocuments })}</li>}
            </ul>
            {editable && !(used && agreed) && (
              <SecondaryButton className="mt-auto" onClick={() => onUse(meaning.meaning)} disabled={busy} aria-label={t('specs.terms.meanings.useNamed', { word: word.word, meaning: meaning.meaning.slice(0, 120) })} data-term-use-meaning="">
                {t('specs.terms.meanings.use')}
              </SecondaryButton>
            )}
          </div>
        )
      })}
    </div>
  )
}
