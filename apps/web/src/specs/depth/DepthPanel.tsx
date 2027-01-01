/**
 * The panel Depth beside a page of requirements (DPH-6, docs/specs/features.md#how-complete-a-page-is): the requirement where the cursor is, with every
 * case of the project's list and the criteria that answer it. In the introduction it is the list of the page's requirements, and **Show all open**
 * makes it the list of what has no answer.
 *
 * The arrow keys go through the cases, each says its state as a word, and Tab leads into the one they stand on.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { depthState } from '@nexgile/spec-model/page-depth'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useKeptMost } from '../../shell/kept-place'
import { openThread } from '../comments/attach'
import { COMMENT_BUTTON } from '../comments/buttons'
import { commentStoreFor } from '../comments/store'
import { DepthPill } from '../components/DepthPill'
import { useFlagsVersion } from '../editor/DocumentPageBar'
import type { SpecDocumentContext } from '../editor/registries'
import { NumberRules, rulesWithoutId } from '../feature-rules/NumberRules'
import { useRules } from '../feature-rules/rule-list'
import { goToPlace } from '../sources/useRequirementSources'
import type { ChatClient } from '../agent/chat/store'
import { askAboutCases, mayAskAgent, type CaseRequest } from './ask-agent'
import { CaseRow } from './CaseRow'
import { setDepthView, useDepthView } from './depth-view'
import { countCases, isOpenCase, type PageCase, type RequirementCases } from './model'
import { usePageCases, type CasesClient, type OpenPageCases } from './use-page-cases'
import { useRequirementHere } from './use-requirement-here'
import { countWords, openWords, requirementName } from './words'
import './depth.css'

export interface DepthPanelProps {
  ctx: SpecDocumentContext
  client: CasesClient & ChatClient
}

interface RowOf {
  one: PageCase
  isCurrent: boolean
  isNext: boolean
  onCurrent(): void
}

const caseKey = (of: Pick<RequirementCases, 'anchor'>, one: Pick<PageCase, 'id'>) => `${of.anchor} ${one.id}`

/** So many cases are drawn at once; a page of sixty requirements can have hundreds without an answer. */
const AT_ONCE = 50

export function DepthPanel({ ctx, client }: DepthPanelProps) {
  const cases = usePageCases()
  return cases && <Panel ctx={ctx} client={client} cases={cases} />
}

function Panel({ ctx, client, cases }: DepthPanelProps & { cases: OpenPageCases }) {
  const { t } = useTranslation()
  useFlagsVersion()
  const box = useRef<HTMLDivElement>(null)
  const isWriting = useCallback(() => box.current?.querySelector('[data-case-form]') != null, [])
  const here = useRequirementHere(ctx, cases.requirements, isWriting)
  const view = useDepthView(ctx.documentId)
  const [said, setSaid] = useState('')
  // where somebody writes an answer the case stays in the list, also when it got one meanwhile
  const [writing, setWriting] = useState<ReadonlySet<string>>(new Set())
  const { requirements, depth } = cases
  const rules = useRules(ctx.documentId)?.items ?? []
  const requirement = requirements.find((one) => one.anchor === here) ?? null
  const hasAgent = mayAskAgent(ctx)
  const mayAnswer = !ctx.shared && ctx.allowed.includes('document.edit')
  const isAllOpen = view === 'open'

  const toHeading = () => focusSoon(() => box.current?.querySelector<HTMLElement>('h2') ?? null)
  const show = (next: 'here' | 'open') => {
    setDepthView(ctx.documentId, next)
    setWriting(new Set())
    toHeading()
  }
  // the last one was answered: there is no list any more
  useEffect(() => {
    if (isAllOpen && depth.open === 0 && writing.size === 0) setDepthView(ctx.documentId, 'here')
  }, [isAllOpen, depth.open, ctx.documentId, writing])

  // on a phone the panel lies over the text: it stays, and shows the cases of the requirement that was pressed
  const pressed = useRef<string | null>(null)
  const choose = (anchor: string) => {
    const isOver = ctx.editor?.isDestroyed === false && ctx.editor.view.dom.closest('[inert]') !== null
    if (goToPlace(ctx.editor, ctx.kind, anchor, { keepsFocus: isOver, keepsCover: isOver }) && isOver) pressed.current = anchor
  }
  useEffect(() => {
    if (here === null || pressed.current !== here) return
    pressed.current = null
    focusSoon(() => box.current?.querySelector<HTMLElement>('h2') ?? null)
  }, [here])

  const ask = (request: CaseRequest, from: Element) => askAboutCases(client, ctx, request, t, from)
  const row = (of: RequirementCases) => ({ one, isCurrent, isNext, onCurrent }: RowOf) => (
    <CaseRow
      key={caseKey(of, one)}
      client={client}
      ctx={ctx}
      requirement={of}
      one={one}
      isCurrent={isCurrent}
      onCurrent={onCurrent}
      isNext={isNext}
      mayAnswer={mayAnswer}
      onFill={hasAgent ? (from) => ask({ kind: 'fill', requirement: of, one }, from) : null}
      onGo={(anchor) => void goToPlace(ctx.editor, ctx.kind, anchor)}
      onSay={async (body) => {
        const failed = await cases.say(of, one.id, body)
        if (!failed) setSaid(t(body.state === 'not_needed' ? 'specs.depth.now.notNeeded' : body.state === 'question' ? 'specs.depth.now.asked' : 'specs.depth.now.takenBack', { name: one.name }))
        return failed
      }}
      onWriting={(isIn) => setWriting((before) => new Set(isIn ? [...before, caseKey(of, one)] : [...before].filter((key) => key !== caseKey(of, one))))}
      onOpenThread={(id) => openThread(commentStoreFor(client, ctx.orgId, ctx.documentId), id)}
    />
  )

  const count = requirement && countCases(requirement.cases)
  const showOpen = depth.open > 0 && (
    <SecondaryButton className={COMMENT_BUTTON} onClick={() => show('open')} data-depth-show-open="">
      {t('specs.depth.showOpen', { count: depth.open, number: formatNumber(depth.open) })}
    </SecondaryButton>
  )
  const status = <p role="status" className="sr-only">{said}</p>

  if (isAllOpen) {
    const open = requirements.flatMap((of) => {
      const waiting = of.cases.filter((one) => isOpenCase(one) || writing.has(caseKey(of, one)))
      return waiting.length > 0 ? [{ of, waiting }] : []
    })
    return (
      <div ref={box} className="depth" data-depth-panel="open">
        <header className="depth-head">
          <button type="button" className="depth-back" onClick={() => show('here')} data-depth-back=""><ArrowLeft aria-hidden="true" />{t('specs.depth.back')}</button>
          <h2 tabIndex={-1}>{openWords(depth.open, t)}</h2>
        </header>
        <OpenCases open={open} row={row} onGo={(anchor) => void goToPlace(ctx.editor, ctx.kind, anchor)} />
        <Foot>{hasAgent && open.length > 0 && <AgentButton words={t('specs.depth.agent.gaps')} onAsk={(from) => ask({ kind: 'fill-all', requirements: open.map(({ of }) => of) }, from)} data-depth-fill="" />}</Foot>
        {status}
      </div>
    )
  }
  if (requirement && count) {
    return (
      <div ref={box} className="depth" data-depth-panel="requirement" data-depth-of={requirement.anchor}>
        <header className="depth-head">
          <span className="depth-head-line">
            <h2 tabIndex={-1}>{t('specs.depth.heading', { requirement: requirementName(requirement.anchor, t), count: requirement.cases.length, number: formatNumber(requirement.cases.length) })}</h2>
            <span data-depth-count="">{countWords(count, t)}</span>
          </span>
          <p dir="auto">{requirement.title}</p>
        </header>
        <CaseList>{(current, setCurrent) => {
          const at = requirement.cases.find((one) => one.id === current) ?? requirement.cases[0]
          const next = requirement.cases.find(isOpenCase)
          return <ul>{requirement.cases.map((one) => row(requirement)({ one, isCurrent: one === at, isNext: one === next, onCurrent: () => setCurrent(one.id) }))}</ul>
        }}</CaseList>
        <Foot>
          {hasAgent && count.open > 0 && <AgentButton words={t('specs.depth.agent.gaps')} onAsk={(from) => ask({ kind: 'fill-all', requirements: [requirement] }, from)} data-depth-fill="" />}
          {hasAgent && count.open === 0 && count.unchecked > 0 && <AgentButton words={t('specs.depth.agent.checkOne')} onAsk={(from) => ask({ kind: 'check', requirements: [requirement], isWholePage: false }, from)} data-depth-check="" />}
          {showOpen}
        </Foot>
        {status}
      </div>
    )
  }
  // a page from before: what it says are requirements as soon as each has its number
  const isUnnumbered = requirements.length === 0 && rulesWithoutId(rules) > 0
  return (
    <div ref={box} className="depth" data-depth-panel="page">
      <header className="depth-head">
        <h2 tabIndex={-1}>{t('specs.depth.page', { count: requirements.length, number: formatNumber(requirements.length) })}</h2>
        <p>{t(isUnnumbered ? 'specs.depth.unnumbered' : requirements.length === 0 ? 'specs.depth.none' : 'specs.depth.outside')}</p>
      </header>
      {isUnnumbered && <NumberRules ctx={ctx} client={client} rules={rules} />}
      {requirements.length > 0 && (
        <ul className="depth-requirements">
          {requirements.map((of) => {
            const { open, unchecked } = countCases(of.cases)
            return (
              <li key={of.anchor}>
                <button type="button" onClick={() => choose(of.anchor)} data-depth-requirement={of.anchor}>
                  <span dir="auto"><b>{requirementName(of.anchor, t)}</b> {of.title}</span>
                  <DepthPill depth={{ state: depthState({ requirements: 1, criteria: of.criteria, open, unchecked }), open }} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <Foot>
        {hasAgent && depth.unchecked > 0 && <AgentButton words={t('specs.depth.agent.checkAll')} onAsk={(from) => ask({ kind: 'check', requirements, isWholePage: true }, from)} data-depth-check="" />}
        {showOpen}
      </Foot>
      {status}
    </div>
  )
}

/** Everything without an answer, under the requirement it belongs to. */
function OpenCases({ open, row, onGo }: { open: ReadonlyArray<{ of: RequirementCases; waiting: readonly PageCase[] }>; row(of: RequirementCases): (props: RowOf) => ReactNode; onGo(anchor: string): void }) {
  const { t } = useTranslation()
  const [shown, setShown] = useKeptMost('depth-open', AT_ONCE)
  const all = open.reduce((sum, { waiting }) => sum + waiting.length, 0)
  let left = shown
  const groups = open.flatMap(({ of, waiting }) => {
    const some = waiting.slice(0, Math.max(0, left))
    left -= some.length
    return some.length > 0 ? [{ of, some }] : []
  })
  const keys = groups.flatMap(({ of, some }) => some.map((one) => caseKey(of, one)))
  return (
    <CaseList>
      {(current, setCurrent) => (
        <>
          {groups.map(({ of, some }) => (
            <section key={of.anchor} className="depth-group">
              <h3><button type="button" onClick={() => onGo(of.anchor)} title={t('specs.depth.goToRequirement')} data-depth-requirement={of.anchor}><b>{requirementName(of.anchor, t)}</b> <span dir="auto">{of.title}</span></button></h3>
              <ul>{some.map((one) => {
                const key = caseKey(of, one)
                return row(of)({ one, isCurrent: key === (current !== null && keys.includes(current) ? current : keys[0]), isNext: key === keys[0], onCurrent: () => setCurrent(key) })
              })}</ul>
            </section>
          ))}
          {all > shown && <SecondaryButton className={COMMENT_BUTTON} onClick={() => setShown(shown + AT_ONCE)} data-depth-more="">{t('specs.depth.more', { count: Math.min(AT_ONCE, all - shown) })}</SecondaryButton>}
        </>
      )}
    </CaseList>
  )
}

/** Its cases are one stop of the Tab key: the arrows, Home and End go through them. */
function CaseList({ children }: { children(current: string | null, setCurrent: (key: string) => void): ReactNode }) {
  const [current, setCurrent] = useState<string | null>(null)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = event.target instanceof Element && !event.target.closest('[data-case-form]') ? event.target.closest('[data-case]')?.querySelector<HTMLElement>('[data-case-name]') : null
    if (!at || event.altKey || event.ctrlKey || event.metaKey) return
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-case-name]')]
    const i = all.indexOf(at)
    const to = { ArrowDown: all[i + 1], ArrowUp: all[i - 1], Home: all[0], End: all.at(-1) }[event.key]
    if (!to) return
    event.preventDefault()
    to.focus()
  }
  return <div className="depth-list" onKeyDown={onKeyDown}>{children(current, setCurrent)}</div>
}

const Foot = ({ children }: { children: ReactNode }) => <footer className="depth-foot">{children}</footer>

/** Sends one request to the agent. What becomes of it is said under the button: that it was sent, or that it waits in the box. */
function AgentButton({ words, onAsk, ...data }: { words: string; onAsk(from: Element): Promise<boolean> } & Readonly<Record<`data-${string}`, string>>) {
  const { t } = useTranslation()
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'waits'>('idle')
  return (
    <>
      <PrimaryButton
        className={COMMENT_BUTTON}
        aria-disabled={state === 'busy' || undefined}
        onClick={async (event) => {
          if (state === 'busy') return
          setState('busy')
          setState((await onAsk(event.currentTarget)) ? 'sent' : 'waits')
        }}
        {...data}
      >
        {words}
      </PrimaryButton>
      {(state === 'sent' || state === 'waits') && <p role="status" className="depth-foot-said">{t(state === 'sent' ? 'specs.depth.agent.asked' : 'specs.depth.agent.waits')}</p>}
    </>
  )
}
