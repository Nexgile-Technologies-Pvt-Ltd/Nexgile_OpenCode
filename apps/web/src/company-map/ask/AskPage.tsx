/**
 * Ask, `/o/:orgSlug/map/ask` (USE-10, docs/cloud/company-map-ask.md): one line for everybody, without a workspace. A question stands in the address by its id alone, so
 * Back, Forward and a page that was loaded again show it, counted again with the numbers of now.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { MapAskStart } from '@nexgile/platform-client'
import { canCreateWorkspace } from '../../cloud/agents/agents-model'
import { NotRead } from '../../cloud/data/parts'
import { dataSettingsPath } from '../../cloud/data/paths'
import { CARD, LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { formatList } from '../../format'
import { takeDraft } from '../../home/draft'
import { Notice } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { settingsPath } from '../../settings/registry'
import { codeOf } from '../../shell/errors'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { MapWords } from '../../studio/ontology/map-text'
import { ChosenWords } from '../chat/ChosenWords'
import type { MapTabProps } from '../tabs'
import { COMPANY_WORDS } from '../words'
import { AskedAnswer } from './AskedAnswer'
import { AskedBefore } from './AskedBefore'
import { AskLine } from './AskLine'
import { askBookFor } from './ask-books'
import { askedIn, askPath, exampleLabel, exampleQuestion, numberWords, wordsIn } from './ask-words'
import { askInCowork, goOnInCowork } from './go-on'

const REREAD_MS = 60_000
const CHIP = 'inline-flex min-h-8 max-w-full items-center rounded-full border border-border bg-raised px-3 py-1 text-start text-label-sm outline-none wrap-anywhere hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'

export default function AskPage({ rest }: MapTabProps) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const mayChat = canCreateWorkspace(org)
  const userId = useSession().session?.user.id ?? ''
  const book = askBookFor(userId, orgId)
  const asked = useSyncExternalStore(book.subscribe, book.snapshot)
  const { id, isWrong } = askedIn(useShellSearch())
  const [linked] = useState(() => ({ id, words: wordsIn(window.location.hash) }))
  const [isOff, setOff] = useState(false)
  const line = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const start = useAnswer(orgId, (signal) => platform.call('companyMap.ask.start', { params: { orgId } }, { signal }))
  usePeriodicRefresh(() => { if (!start.reading) start.again() }, REREAD_MS)
  const onOff = useCallback(() => {
    setOff(true)
    void flagsStore.load(orgId)
  }, [orgId])
  useEffect(() => { if (codeOf(start.error) === 'feature_disabled') onOff() }, [start.error, onOff])

  // Whoever comes back to Ask finds what they looked at; Back to the empty page shows the empty page
  const isNew = useRef(true)
  useEffect(() => {
    if (!isNew.current) return
    isNew.current = false
    // typed on the first page: it is asked at once
    const draft = takeDraft('map', slug)
    if (draft !== null && draft.text.trim() !== '') return navigateShell(askPath(slug, book.ask(draft.text)), { replace: true })
    if (id === null && !isWrong && book.last !== null) navigateShell(askPath(slug, book.last), { replace: true })
    // its words are read, and stay in no history
    else if (linked.words !== null) navigateShell(`${window.location.pathname}${window.location.search}`, { replace: true })
  }, [id, isWrong, book, slug, linked])
  const mayAsk = start.value !== null && start.value.waits !== 'right' && start.value.waits !== 'off'
  // before the page is drawn: what stands below the question waits for its answer then, and is not pushed away by it
  useLayoutEffect(() => {
    if (id === null) return
    book.last = id
    if (mayAsk) book.open(id, id === linked.id ? linked.words : null)
  }, [id, book, mayAsk, linked])

  const chain = book.chain(id)
  const last = chain.at(-1)
  const ask = (question: string, follows: string | null = null) => navigateShell(askPath(slug, book.ask(question, { follows })))
  // the newest question comes into view, and stays readable from its first word on
  useEffect(() => {
    if (id === null) return
    thread.current?.querySelector(`[data-asked="${id}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [id, last?.state])

  if (isOff) return <FeatureDisabledPage flag="cloud.company_map" />
  if (rest !== '') return <div className="p-4 sm:p-6"><Notice>{t('companyMap.ask.wrongAddress')}</Notice></div>
  const { value } = start
  if (value === null) return <div className="p-4 sm:p-6">{start.error === null ? <LoadingRows label={t('companyMap.loading')} /> : <NotRead error={start.error} reading={start.reading} onRetry={start.again} />}</div>
  const ends = [...asked.values()].map((one) => `${one.id}${one.state}`).join()
  return (
    <div className="mx-auto grid w-full max-w-[84rem] min-w-0 gap-x-8 gap-y-6 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_19rem]" data-ask-page={value.waits ?? 'ready'}>
      <div className="mx-auto flex w-full max-w-[54rem] min-w-0 flex-col gap-4">
        <h2 className="text-center text-2xl font-semibold tracking-tight wrap-anywhere">{t('companyMap.ask.title')}</h2>
        {value.waits === null
          ? (
            <>
              <AskLine isBig field={line} typed={{ in: book.typed, of: '' }} label={t('companyMap.ask.title')} placeholder={t('companyMap.ask.placeholder')} onAsk={ask} />
              {value.examples.length > 0 && (
                <ul role="list" aria-label={t('companyMap.ask.examples')} className="flex min-w-0 flex-wrap justify-center gap-2" data-examples={value.examples.length} data-print-hide="">
                  {value.examples.map((example) => <li key={`${example.kind} ${example.connection} ${example.text}`} className="max-w-full min-w-0"><button type="button" className={CHIP} title={exampleQuestion(example, t)} onClick={() => ask(exampleQuestion(example, t))} data-example={example.kind}><bdi className="line-clamp-2">{exampleLabel(example, t)}</bdi></button></li>)}
                </ul>
              )}
            </>
          )
          : <Waits start={value} waits={value.waits} slug={slug} />}
        {isWrong && <Notice>{t('companyMap.ask.wrongAddress')}</Notice>}
        {chain.length > 0 && (
          <div ref={thread} className="flex min-w-0 flex-col gap-5 pt-1" data-thread={chain.length}>
            {chain.map((one) => (
              <AskedAnswer key={one.id} book={book} asked={one} place={{ orgId, slug, goOn: mayChat ? (answer) => goOnInCowork({ userId, orgId, slug, answer }, t) : null, inCowork: mayChat ? (question) => askInCowork(slug, question) : null }} onAsk={ask} onOff={onOff} />
            ))}
            {last?.state === 'done' && value.waits === null && <AskLine key={last.id} typed={{ in: book.typed, of: last.id }} label={t('companyMap.ask.after')} placeholder={t('companyMap.ask.afterPlaceholder')} onAsk={(question) => ask(question, last.id)} />}
          </div>
        )}
        <p role="status" className="sr-only" data-answer-read="">{last?.state === 'done' ? saidOf(last.answer, t) : ''}</p>
      </div>
      {value.waits !== 'right' && (
        // not for paper: an answer goes to a meeting, and what somebody asked before is theirs alone
        <aside className="mx-auto flex w-full max-w-[54rem] min-w-0 flex-col gap-3" aria-label={t('companyMap.ask.beside')} data-print-hide="">
          {value.waits !== 'off' && (
            <AskedBefore
              orgId={orgId} slug={slug} shown={id} stamp={ends}
              onForgotten={(one) => {
                const ids = one === 'all' ? one : book.withTheWordsOf(one)
                const isShown = id !== null && (ids === 'all' || ids.includes(id))
                book.forget(ids)
                if (isShown) leadOn(askPath(slug), { replace: true })
              }}
            />
          )}
          <MapWords.Provider value={COMPANY_WORDS}><ChosenWords client={platform} orgId={orgId} stamp="" className={`${CARD} flex min-w-0 flex-col gap-2 p-4`} /></MapWords.Provider>
          <MaySee sources={value.sources} />
        </aside>
      )}
    </div>
  )
}

/** The answer in one sentence, for who does not see it come. */
function saidOf(answer: NonNullable<ReturnType<ReturnType<typeof askBookFor>['chain']>[number]['answer']> | null, t: ReturnType<typeof useTranslation>['t']): string {
  if (!answer) return ''
  const number = answer.card ? numberWords(answer.card) : null
  return number !== null ? t('companyMap.ask.said.number', { number }) : t(answer.card ? 'companyMap.ask.said.rows' : 'companyMap.ask.said.none')
}

/** Before the first question: whose rights count, and who reads what was asked. */
function MaySee({ sources }: { sources: MapAskStart['sources'] }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('companyMap.ask.see.title')} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-sunken p-4 text-label-sm" data-may-see={sources.length}>
      <h2 className="text-label font-semibold">{t('companyMap.ask.see.title')}</h2>
      {sources.length > 0 && <p className="wrap-anywhere">{t('companyMap.ask.see.sources', { count: sources.length, sources: formatList(sources.map(({ name }) => name)) })}</p>}
      <p>{t('companyMap.ask.see.record')}</p>
      <p>{t('companyMap.ask.see.kept')}</p>
    </section>
  )
}

/** Why nobody can ask here now, and what this person can do about it. */
function Waits({ start: { may }, waits, slug }: { start: MapAskStart; waits: NonNullable<MapAskStart['waits']>; slug: string }) {
  const { t } = useTranslation()
  const mayDo = waits === 'model' ? may.setModel : may.connect
  const href = waits === 'model' ? settingsPath(slug, 'ai') : dataSettingsPath(slug)
  const canLead = mayDo && waits !== 'right' && waits !== 'off'
  return (
    <section className={`${CARD} flex flex-col items-start gap-2 p-5`} data-waits={waits}>
      <h3 className="text-label-lg font-semibold">{t(`companyMap.ask.waits.${waits}.title`)}</h3>
      <p className="text-label text-secondary">{t(canLead ? `companyMap.ask.waits.${waits}.yours` : `companyMap.ask.waits.${waits}.others`)}</p>
      {canLead && <ShellLink href={href} className={LINK} data-waits-lead="">{t(`companyMap.ask.waits.${waits}.lead`)}</ShellLink>}
    </section>
  )
}
