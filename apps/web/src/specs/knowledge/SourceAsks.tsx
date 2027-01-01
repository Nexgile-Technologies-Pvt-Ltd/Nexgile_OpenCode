/**
 * **Asked for** (SRC-8, #911), above the organisation's sources for its Owners and Admins: what the Admins of projects need
 * from the organisation's documents, in their words. Sharing a source with the project answers it; what can't be answered
 * is put aside. Nothing is shown while nobody asks, except to somebody whom the notification brought here.
 */
import { unlessGone } from '../specs-errors'
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageCircleQuestion } from 'lucide-react'
import type { KnowledgeSource, KnowledgeSourceAskList, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { formatShortDateTime } from '../../settings/format'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { sharingProblem, throughWords } from './sharing-model'
import { isLetGo, isPreview, SOURCES_REFRESH_MS } from './sources-model'

/** The notification about a question leads to it. */
export const ASKS_ANCHOR = 'asked'

export type SharedChoice = Pick<KnowledgeSource, 'id' | 'name' | 'kind' | 'state' | 'projectId' | 'shared' | 'connectionName' | 'connectionAt'>
/** What can answer a question: a source for everyone is in every project already. */
export const canAnswerWith = (source: SharedChoice): boolean => source.projectId === null && source.kind !== 'api' && source.shared && !isPreview(source) && !isLetGo(source)

export interface SourceAsksProps {
  orgId: string
  /** The organisation's sources as they were last read. */
  sources: readonly SharedChoice[]
  /** Another number when a source was shared elsewhere on the page. */
  round: number
  client: Pick<PlatformClient, 'call'>
  onShared(): void
}

export function SourceAsks({ orgId, sources, round, client, onShared }: SourceAsksProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [list, setList] = useState<KnowledgeSourceAskList | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [came] = useState(() => typeof window !== 'undefined' && window.location.hash === `#${ASKS_ANCHOR}`)
  const heading = useRef<HTMLHeadingElement>(null)
  const turn = useRef(0)

  const read = useCallback(async () => {
    const mine = ++turn.current
    try {
      const answer = await client.call('specs.knowledgeShared.asks', { params: { orgId } })
      if (mine !== turn.current) return
      setList(answer)
      setProblem(null)
    } catch (error) {
      if (mine === turn.current) setProblem(sharingProblem(error))
    }
  }, [client, orgId])
  useEffect(() => {
    void read()
    return () => void (turn.current += 1)
  }, [read, round])
  usePeriodicRefresh(() => void read(), SOURCES_REFRESH_MS)

  const ready = list !== null
  useEffect(() => {
    if (!ready || !came) return
    heading.current?.scrollIntoView({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [ready, came])
  // The row that was answered goes away with the button that was pressed
  const answered = useRef(false)
  useEffect(() => {
    if (!answered.current) return
    answered.current = false
    heading.current?.focus()
  }, [list])
  const [kept, setKept] = useState(came)

  const done = (words: string) => {
    setAnnouncement(words)
    setKept(true)
    answered.current = true
    void read()
  }

  // Of a question that can't be read the page says nothing, unless the person came for it
  if (!list || (list.asks.length === 0 && !kept)) return problem && came ? <SpecsProblemNotice problem={problem} onRetry={() => void read()} /> : null
  return (
    <section aria-labelledby={ASKS_ANCHOR} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-6" data-knowledge-asks={list.total}>
      <div className="flex min-w-0 items-center gap-3">
        <MessageCircleQuestion aria-hidden="true" className="size-10 shrink-0 rounded-lg bg-accent-tint p-2.5 text-accent" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={ASKS_ANCHOR} ref={heading} tabIndex={-1} className="scroll-mt-4 rounded text-label-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {t('specs.knowledge.asks.title')}
          </h2>
          <p className="text-label-sm text-foreground/70">{t(list.asks.length > 0 ? 'specs.knowledge.asks.intro' : 'specs.knowledge.asks.none')}</p>
        </div>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {list.asks.length > 0 && (
        <ul className={SPECS_LIST}>
          {list.asks.map((ask) => (
            <SourceAskRow
              key={ask.project.id}
              ask={ask}
              orgId={orgId}
              sources={sources.filter(canAnswerWith)}
              client={client}
              locale={locale}
              onShared={(source) => {
                done(t('specs.knowledge.asks.shared', { source, project: ask.project.name }))
                onShared()
              }}
              onPutAside={() => done(t('specs.knowledge.asks.putAsideDone', { project: ask.project.name }))}
            />
          ))}
        </ul>
      )}
      {list.total > list.asks.length && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.asks.more', { count: list.total - list.asks.length, number: formatNumber(list.total - list.asks.length, { locale }) })}</p>}
    </section>
  )
}

export function SourceAskRow({ ask, orgId, sources, client, locale, onShared, onPutAside }: { ask: KnowledgeSourceAskList['asks'][number]; orgId: string; sources: readonly SharedChoice[]; client: Pick<PlatformClient, 'call'>; locale: string; onShared(source: string): void; onPutAside(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState('')
  const [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const select = useRef<HTMLSelectElement>(null)
  const { project } = ask
  const when = formatShortDateTime(ask.askedAt, locale) ?? ''
  const source = sources.find((s) => s.id === chosen)

  async function run(work: () => Promise<void>, after: () => void) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await work()
      after()
    } catch (error) {
      setProblem(sharingProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const share = () => {
    setMissing(!source)
    if (!source) return select.current?.focus()
    void run(async () => void (await client.call('specs.knowledgeShared.projects.change', { params: { orgId, sourceId: source.id }, body: { add: [project.id] } })), () => onShared(source.name))
  }
  const putAside = () => void run(async () => void (await unlessGone(client.call('specs.knowledgeShared.dropAsk', { params: { orgId, projectId: project.id } }))), onPutAside)

  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 text-label-sm sm:p-4" data-knowledge-asked-by={project.key}>
      <h3 id={`${id}-project`} className="min-w-0 break-words text-label font-medium">
        {project.name} <span className="font-normal text-foreground/65">{project.key}</span>
      </h3>
      <p className="text-foreground/70">{ask.askedBy ? t('specs.knowledge.shared.ask.askedBy', { person: ask.askedBy, when }) : t('specs.knowledge.shared.ask.asked', { when })}</p>
      <p className="whitespace-pre-wrap wrap-anywhere">{ask.note}</p>
      {sources.length === 0 && <p className="text-foreground/70">{t('specs.knowledge.asks.noSources')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {sources.length > 0 && (
          <>
            <label htmlFor={`${id}-source`} className="sr-only">
              {t('specs.knowledge.asks.choose', { project: project.name })}
            </label>
            <select
              ref={select}
              id={`${id}-source`}
              className={`h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${missing ? 'border-destructive' : 'border-border'}`}
              value={source ? chosen : ''}
              disabled={busy}
              aria-invalid={missing ? true : undefined}
              aria-describedby={missing ? `${id}-missing` : undefined}
              onChange={(event) => {
                setChosen(event.target.value)
                setMissing(false)
              }}
              data-knowledge-asked-source=""
            >
              <option value="">{t('specs.knowledge.asks.chooseSource')}</option>
              {sources.map((s) => {
                const through = throughWords(s)
                return (
                  <option key={s.id} value={s.id}>
                    {through ? `${s.name} · ${t(through.key, through.values)}` : s.name}
                  </option>
                )
              })}
            </select>
            <SecondaryButton className="min-h-9" disabled={busy} aria-label={t('specs.knowledge.asks.shareWith', { project: project.name })} onClick={share} data-knowledge-asked-share="">
              {t('specs.knowledge.asks.share')}
            </SecondaryButton>
          </>
        )}
        <SecondaryButton className="min-h-9" disabled={busy} aria-label={t('specs.knowledge.asks.putAsideOf', { project: project.name })} onClick={putAside} data-knowledge-asked-aside="">
          {t('specs.knowledge.asks.putAside')}
        </SecondaryButton>
      </div>
      {missing && (
        <p id={`${id}-missing`} role="alert" className="text-destructive">
          {t('specs.knowledge.asks.sourceMissing')}
        </p>
      )}
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}
