/**
 * DPH-5: **Is it complete?** at the top of the Agent panel, beside a page of requirements: for each case of the project's list how many requirements
 * answer it, and one button that has a second agent fill the gaps. What it adds comes as suggestions, and what nobody knows as questions.
 *
 * The numbers are those of the panel Depth (`usePageCases`), so they follow the text. The check itself is read from the platform.
 */
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, Ruler } from 'lucide-react'
import type { DepthCheck, DocumentDepthCheck, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { agentProblem, type AgentProblem } from '../agent/model'
import { isJobEventOf } from '../agent/useJobEvents'
import { pageSlot } from '../agent/chat/page-slot'
import { useProjectEventsOf } from '../design-docs/links-store'
import { showDepth } from '../depth/depth-view'
import { useCasesCome, useMayHaveCases, usePageCases, type OpenPageCases } from '../depth/use-page-cases'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { useAnswerOrder } from '../hooks/answer-order'
import { useAskAgain } from './follow'
import { LookLine } from './LookLine'
import { isAtWork, linesAtFirst, lookAtPage } from './words'

type Client = Pick<PlatformClient, 'call'>
type DocumentLook = ReturnType<typeof useDocumentLook>
export type LookedDocument = Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'shared' | 'projectEvents'>

export function CompleteCard({ ctx, client }: { ctx: SpecDocumentContext; client: Client }) {
  const slot = useSyncExternalStore(pageSlot.subscribe, pageSlot.snapshot, () => null)
  const mayHaveCases = useMayHaveCases(ctx)
  return slot && mayHaveCases && !ctx.guest && !ctx.shared && createPortal(<CardOfPage key={ctx.documentId} ctx={ctx} client={client} />, slot)
}

/** The check is asked for with the cases and not after them: the card comes whole. */
function CardOfPage({ ctx, client }: { ctx: SpecDocumentContext; client: Client }) {
  const cases = usePageCases()
  const look = useDocumentLook(client, ctx)
  const casesCome = useCasesCome()
  if (casesCome || look.isOnTheWay) return <div data-answer-waits="" />
  return cases && cases.requirements.length > 0 && <Card ctx={ctx} client={client} cases={cases} look={look} />
}

/** What the platform says of the page's newest check, kept fresh while one is at work. */
export function useDocumentLook(client: Client, ctx: LookedDocument) {
  const { orgId, documentId } = ctx
  const [said, setSaid] = useState<DocumentDepthCheck | null>(null)
  /** The first reading failed: without it the card has no button, and nobody would know why. */
  const [isMissing, setMissing] = useState(false)
  const order = useAnswerOrder()
  const read = useCallback(async () => {
    const counts = order.ask()
    const now = await client.call('specs.depthCheck.ofDocument', { params: { orgId, documentId } })
    if (counts()) setSaid(now)
    setMissing(false)
    return now.check !== null && isAtWork(now.check)
  }, [client, order, orgId, documentId])
  useEffect(() => void read().catch(() => setMissing(true)), [read])
  // also one that somebody else asked for, or that began by itself after the agent suggested something
  useProjectEventsOf(orgId, eventsProjectOf(ctx), (event) => isJobEventOf(event, documentId), () => void read().catch(() => {}))
  useAskAgain(said?.check && isAtWork(said.check) ? said.check.id : isMissing ? documentId : null, read)
  const put = (check: DepthCheck) => {
    order.changed()
    setSaid((before) => before && { ...before, check, mayStop: isAtWork(check) && before.mayStop, mayStart: before.mayStart })
  }
  return { said, read, put, isOnTheWay: said === null && !isMissing }
}

export function Card({ ctx, client, cases, look: { said, read, put } }: { ctx: LookedDocument; client: Client; cases: Pick<OpenPageCases, 'requirements'>; look: Pick<DocumentLook, 'said' | 'read' | 'put'> }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [isWhole, setIsWhole] = useKeptOpen('depth-check')
  const [isStarting, setIsStarting] = useState(false)
  const [problem, setProblem] = useState<AgentProblem | null>(null)
  const { cases: all, gaps, unchecked } = lookAtPage(cases.requirements)
  const lines = isWhole ? all : linesAtFirst(all)
  const check = said?.check ?? null
  const works = check !== null && isAtWork(check)
  const asked = all.reduce((sum, one) => sum + one.asked, 0)
  const start = async () => {
    if (isStarting) return
    setIsStarting(true)
    setProblem(null)
    try {
      put(await client.call('specs.depthCheck.start', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body: {} }))
      await read().catch(() => {})
    } catch (error) {
      setProblem(agentProblem(error))
    }
    setIsStarting(false)
  }
  return (
    <section aria-labelledby={`${id}-title`} className="mb-3 flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-background px-3 py-2.5 text-label-sm" data-complete-card="">
      <h3 id={`${id}-title`} className="flex items-center gap-2 font-semibold"><Ruler aria-hidden="true" className="size-4 shrink-0" />{t('specs.depthCheck.card.title')}</h3>
      {all.length === 0 ? <p data-complete-unlooked="">{t('specs.depthCheck.card.unlooked')}</p> : (
        <ul className="flex min-w-0 flex-col gap-1" id={`${id}-cases`}>
          {lines.map((one) => {
            const isFull = one.answered === one.of
            const Icon = isFull ? CircleCheck : CircleAlert
            return (
              <li key={one.id} className="flex min-w-0 items-start gap-2 leading-normal" data-complete-case={one.id} data-complete-full={isFull}>
                <span className="flex h-[1.5em] shrink-0 items-center"><Icon aria-hidden="true" className={`size-4 ${isFull ? 'text-success' : 'text-info'}`} /></span>
                <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">{one.name}</span>
                <span className="shrink-0 tabular-nums">{t('specs.depthCheck.card.of', { answered: formatNumber(one.answered), all: formatNumber(one.of) })}</span>
              </li>
            )
          })}
        </ul>
      )}
      {all.length > lines.length && <button type="button" className="w-fit rounded-sm text-foreground/80 underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" onClick={() => setIsWhole(true)} aria-controls={`${id}-cases`} data-complete-all="">{t('specs.depthCheck.card.all', { count: all.length })}</button>}
      {all.length > 0 && unchecked > 0 && <p className="text-foreground/80" data-complete-unchecked={unchecked}>{t('specs.depthCheck.card.unchecked', { count: unchecked, number: formatNumber(unchecked) })}</p>}
      {check && (
        <LookLine
          isPart
          check={check}
          locale={i18n.language}
          actions={said?.mayStop && works ? { onStop: async (now) => {
            put(await client.call('specs.depthCheck.stop', { params: { orgId: ctx.orgId, checkId: now.id }, body: {} }))
            await read().catch(() => {})
          } } : undefined}
        />
      )}
      {!works && (
        <div className="flex flex-wrap gap-1.5 pt-0.5 empty:hidden">
          {said?.mayStart && gaps + unchecked > 0 && (
            <PrimaryButton className="h-7 px-2 text-label-sm pointer-coarse:min-h-11" aria-disabled={isStarting || undefined} onClick={() => void start()} data-complete-fill={gaps}>
              {isStarting ? t('specs.depthCheck.card.starting') : gaps > 0 ? t('specs.depthCheck.card.fill', { count: gaps, number: formatNumber(gaps) }) : t('specs.depthCheck.card.look')}
            </PrimaryButton>
          )}
          {gaps + asked > 0 && <SecondaryButton className="h-7 px-2 text-label-sm pointer-coarse:min-h-11" onClick={() => showDepth(ctx.documentId, 'open')} data-complete-show="">{t('specs.depthCheck.card.show')}</SecondaryButton>}
        </div>
      )}
      {problem && !problem.silent && <p role="alert" className="text-destructive" data-complete-problem={problem.key}>{t(problem.key, problem.values)}</p>}
    </section>
  )
}
