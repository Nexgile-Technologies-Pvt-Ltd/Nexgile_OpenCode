/**
 * NXT-2: a question that several models answered, `/o/:orgSlug/specs/:projectKey/answers/:id`: each answer with its place and what it cost, what is
 * left of all of them, where they do not agree, and how they judged each other. It is an answer of the person's own chat, so nobody else sees it.
 *
 * - An answer is opened beside the page (`?sheet=answer:A`), with what the others found wrong in it.
 * - **Keep the answer in the design** asks the agent for it in the same chat: it suggests a text, and a person decides, as always.
 * - The names of the models stand under Details only.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CirclePause, MessageSquareText, RotateCcw } from 'lucide-react'
import { createIdempotencyKey, type SeveralAnswer, type SeveralAnswers, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import NotFoundPage from '../../../shell/NotFoundPage'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { wayFromHere } from '../../../shell/router'
import { useShownAs } from '../../../shell/was-here'
import { useCopyLinkEntry } from '../../components/copy-link'
import { PageBar } from '../../components/PageBar'
import { ProjectFrame } from '../../components/ProjectFrame'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { openSheet, useSheet, type SheetRef } from '../../components/sheet-address'
import { SideSheet } from '../../components/SideSheet'
import { SPECS_PANEL } from '../../components/specs-styles'
import { useSearchAndAgent } from '../../components/useSearchAndAgent'
import { WithProject } from '../../pages/WithProject'
import { askPath, severalAnswersPath } from '../../paths'
import { useMayAsk } from '../may-ask'
import { costWords, type AgentProblem } from '../model'
import { openForQuestion } from '../setup-wanted'
import { AnswerMarkdown } from '../chat/AnswerMarkdown'
import type { ChatPlace } from '../chat/answer'
import { openProblem } from '../chat/model'
import { chatStoreFor, type ChatClient } from '../chat/store'
import { AGREE_KEYS, answerThatIsLeft, costLine, costSaid, farWords, isJudged, isOver, keepRequest, mayKeep, noteWords, PLACE_KEYS, stepWords, titleWords, whyWords, wrongIn } from './model'
import { useSeveralAnswers } from './use-several-answers'
import './several-answers.css'

const ANSWER_SHEET = 'answer'

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  severalId: string
  client: ChatClient
}

export default function SeveralAnswersPage({ projectKey, severalId, client = platform }: { projectKey: string; severalId: string; client?: ChatClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Page key={`${org.orgId}:${project.id}:${severalId}`} org={org} project={project} severalId={severalId} client={client} />} />
}

function Page({ org, project, severalId, client }: PageProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const heading = usePageHeadingFocus()
  const { state, reload, refresh } = useSeveralAnswers(client, org.orgId, severalId)
  const several = state.status === 'ready' ? state.data : null
  const [search, agent] = useSearchAndAgent(org, project)
  const mayAsk = useMayAsk(org, project.id)
  const copyLink = useCopyLinkEntry()
  const sheet = useSheet()
  const [isAsking, setIsAsking] = useState(false)
  const [problem, setProblem] = useState<AgentProblem | null>(null)
  const [busy, setBusy] = useState<'stop' | 'keep' | null>(null)
  const running = useRef(false)
  useShownAs(several?.question)
  const problemOfPage = state.status === 'error' ? openProblem(state.error) : null
  // of somebody else, of another project, or deleted with its chat
  if (problemOfPage?.key === 'specs.agent.chat.errors.chatGone' || (several && several.projectId !== project.id)) return <NotFoundPage />

  const place: ChatPlace = { orgSlug: org.slug, projectKey: project.key }
  const run = async (what: NonNullable<typeof busy>, action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(what)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      const why = openProblem(error)
      if (!why.silent) setProblem(why)
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const stop = (now: SeveralAnswers) => run('stop', async () => {
    await client.call('specs.agentChats.cancel', { params: { orgId: org.orgId, chatId: now.chatId } })
    refresh()
  })
  const store = () => chatStoreFor(client, { orgId: org.orgId, projectId: project.id })
  const keep = (now: SeveralAnswers, from: HTMLElement | null) => run('keep', async () => {
    const chats = store()
    openForQuestion({ from })
    if (chats.snapshot().chatId !== now.chatId) await chats.open(now.chatId)
    // a refusal stands in the chat, above its box
    await chats.ask(keepRequest(now, t), now.document ? { context: { kind: 'document', documentId: now.document.id } } : undefined)
    refresh()
  })
  const again = async (now: SeveralAnswers) => {
    const leadOn = wayFromHere()
    const sent = await client.call('specs.severalAnswers.again', { params: { orgId: org.orgId, severalId: now.line.id }, body: {} }, { idempotencyKey: createIdempotencyKey() })
    setIsAsking(false)
    if (store().snapshot().chatId === now.chatId) void store().readAgain()
    if (sent.answer.several) leadOn(severalAnswersPath(org.slug, project.key, sent.answer.several.id))
  }

  const line = several?.line
  const over = line !== undefined && isOver(line)
  const title = line ? titleWords(line, t) : t('specs.severalAnswers.card.label')
  const actions = several && (over
    ? ([
        several.mayAskAgain && mayAsk && { id: 'again', label: t('specs.severalAnswers.again.button'), icon: RotateCcw, onSelect: () => setIsAsking(true), data: { 'data-several-again': '' } },
        mayAsk && mayKeep(project.allowed, several) && { id: 'keep', label: t('specs.severalAnswers.keep.button'), icon: Check, primary: true, busy: busy === 'keep', onSelect: (from: HTMLElement | null) => void keep(several, from), data: { 'data-several-keep': '' } },
      ] as const)
    : ([{ id: 'stop', label: t(busy === 'stop' ? 'specs.severalAnswers.stopping' : 'specs.severalAnswers.stop'), icon: CirclePause, busy: busy === 'stop', onSelect: () => void stop(several), data: { 'data-several-stop': '' } }] as const))
  const bar = (
    <PageBar
      title={title}
      headingRef={heading}
      fact={t('specs.severalAnswers.fact')}
      actions={actions ?? []}
      menu={[
        { id: 'chat', entries: [agent, several ? { id: 'chat', label: t('specs.severalAnswers.menu.chat'), icon: MessageSquareText, href: askPath(org.slug, project.key, several.chatId) } : false] },
        { id: 'page', entries: [search, copyLink(severalAnswersPath(org.slug, project.key, severalId))] },
      ]}
    />
  )
  const open = sheet?.kind === ANSWER_SHEET ? several?.answers.find((a) => a.key === sheet.id) : undefined
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={null} title={title} bar={bar}>
      <div className="several-page" data-several-page={line?.state ?? state.status}>
        {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.severalAnswers.loading')} />}
        {problemOfPage && <SpecsProblemNotice problem={problemOfPage} onRetry={reload} />}
        {problem && <SpecsProblemNotice problem={problem} />}
        {several && <SeveralResult several={several} place={place} locale={locale} />}
      </div>
      {several && open && sheet && <AnswerSheet several={several} answer={open} sheet={sheet} place={place} locale={locale} />}
      {several && isAsking && (
        <ConfirmDialog
          name="several-again"
          title={t('specs.severalAnswers.again.title')}
          description={<p>{t('specs.severalAnswers.again.text')}{several.line.namedUsd !== null && <> {t('specs.severalAnswers.again.cost', { cost: costWords(several.line.costUsd ?? several.line.namedUsd, locale) })}</>}</p>}
          confirmLabel={t('specs.severalAnswers.again.button')}
          busyLabel={t('specs.severalAnswers.again.busy')}
          describe={openProblem}
          onConfirm={() => again(several)}
          onClose={() => setIsAsking(false)}
        />
      )}
    </ProjectFrame>
  )
}

export function SeveralResult({ several, place, locale }: { several: SeveralAnswers; place: ChatPlace; locale: string }) {
  const { t } = useTranslation()
  const { line, answers } = several
  const over = isOver(line)
  const note = noteWords(several, t, locale)
  return (
    <>
      <p className="several-question" dir="auto" data-several-question="">{several.question}</p>
      {!over && (
        <p className="several-now" role="status" data-several-now={line.state === 'waiting' ? 'waiting' : line.step}>
          <span className="font-semibold">{stepWords(line, t)}.</span> {[farWords(line, t), costSaid(line, t, locale)].filter(Boolean).join(' · ')}
        </p>
      )}
      {note && <div data-several-note=""><Notice tone={line.state === 'failed' ? 'error' : 'info'}>{note}</Notice></div>}
      <ul className="several-cards" aria-label={t('specs.severalAnswers.answers')}>
        {answers.map((answer) => <AnswerCard key={answer.key} answer={answer} isOver={over} locale={locale} />)}
      </ul>
      {!(over && line.answered === 0) && (
        <div className="several-below">
          <Left several={several} place={place} />
          <Judged several={several} locale={locale} />
        </div>
      )}
      <Details several={several} locale={locale} />
    </>
  )
}

const Letter = ({ of, isBest = false }: { of: string; isBest?: boolean }) => <span className="several-letter" data-best={isBest || undefined} aria-hidden="true">{of}</span>

function AnswerCard({ answer: a, isOver: over, locale }: { answer: SeveralAnswer; isOver: boolean; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const isBest = a.place === 1
  const standing = a.state === 'failed' ? t('specs.severalAnswers.answer.failed') : a.state === 'waiting' ? t(over ? 'specs.severalAnswers.answer.never' : 'specs.severalAnswers.answer.waiting') : a.place !== null ? t(PLACE_KEYS[a.place]!) : t('specs.severalAnswers.answer.noPlace')
  const cost = a.costUsd === null ? null : costWords(a.costUsd + (a.judgementUsd ?? 0), locale)
  return (
    <li className={`${SPECS_PANEL} several-card`} data-several-answer={a.key} data-place={a.place ?? undefined} data-state={a.state} aria-labelledby={`${id}-name`}>
      <div className="several-card-top">
        <Letter of={a.key} isBest={isBest} />
        <span id={`${id}-name`} className="font-semibold"><span className="sr-only">{t('specs.severalAnswers.answer.name', { key: a.key })}: </span>{standing}</span>
        {cost && <span className="several-card-cost" data-several-answer-cost={a.costUsd}>{cost}</span>}
      </div>
      {a.state === 'done' && (
        <>
          <h2 className="several-card-head" dir="auto">{a.headline}</h2>
          {a.line && <p className="several-card-line" dir="auto">{a.line}</p>}
          <SecondaryButton className="several-card-read" aria-label={t('specs.severalAnswers.answer.readNamed', { key: a.key })} onClick={() => openSheet({ kind: ANSWER_SHEET, id: a.key })} data-sheet-link={`${ANSWER_SHEET}:${a.key}`}>
            {t('specs.severalAnswers.answer.read')}
          </SecondaryButton>
        </>
      )}
      {a.state === 'failed' && <p className="several-card-line">{whyWords(a.reason, t)}</p>}
      {a.state === 'waiting' && !over && <span className="several-card-wait" aria-hidden="true" />}
    </li>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section className="several-part"><h3>{title}</h3>{children}</section>
}

/** What is left of all answers, where they agree, where not and why, what none of them knew, and what can go wrong. */
function Left({ several, place }: { several: SeveralAnswers; place: ChatPlace }) {
  const { t } = useTranslation()
  const { result, citations, line } = several
  const id = useId()
  const left = isOver(line) ? answerThatIsLeft(several) : null
  const drawn = (words: string) => <AnswerMarkdown text={words} citations={citations} place={place} />
  const list = (lines: readonly string[]) => <ul className="several-lines">{lines.map((words, i) => <li key={i}>{drawn(words)}</li>)}</ul>
  return (
    <section className={`${SPECS_PANEL} several-left`} aria-labelledby={`${id}-title`} data-several-left={left ? (left.of ?? 'all') : ''}>
      <h2 id={`${id}-title`}>{t(isOver(line) && line.answered === 1 ? 'specs.severalAnswers.left.titleSingle' : 'specs.severalAnswers.left.title')}</h2>
      {left ? <AnswerMarkdown text={left.text} citations={citations} place={place} diagrams /> : <p className="several-soft">{t(isOver(line) ? 'specs.severalAnswers.left.nothing' : 'specs.severalAnswers.left.coming')}</p>}
      {result && result.agree.length > 0 && <Part title={t(AGREE_KEYS[line.answered] ?? AGREE_KEYS[4]!)}>{list(result.agree)}</Part>}
      {result && result.differ.length > 0 && (
        <Part title={t('specs.severalAnswers.left.differ')}>
          <ul className="several-differ" data-several-differ={result.differ.length}>
            {result.differ.map((d, i) => (
              <li key={i}>
                <div className="font-medium">{drawn(d.about)}</div>
                <ul>
                  {d.says.map(({ key, what }) => <li key={key}><Letter of={key} /><span className="sr-only">{t('specs.severalAnswers.answer.name', { key })}: </span><div>{drawn(what)}</div></li>)}
                </ul>
                {d.why && <div className="several-soft">{drawn(t('specs.severalAnswers.left.why', { why: d.why }))}</div>}
              </li>
            ))}
          </ul>
        </Part>
      )}
      {result && result.nobody.length > 0 && <Part title={t('specs.severalAnswers.left.nobody')}>{list(result.nobody)}</Part>}
      {result && result.risks.length > 0 && <Part title={t('specs.severalAnswers.left.risks')}>{list(result.risks)}</Part>}
    </section>
  )
}

function Judged({ several, locale }: { several: SeveralAnswers; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { line, answers } = several
  const placed = isJudged(line) ? answers.filter((a) => a.places.length > 0) : []
  const judges = placed[0]?.places.map((p) => p.judge) ?? []
  return (
    <section className={`${SPECS_PANEL} several-judged`} aria-labelledby={`${id}-title`} data-several-judged={placed.length}>
      <h2 id={`${id}-title`}>{t('specs.severalAnswers.judged.title')}</h2>
      {placed.length > 0 ? (
        <table>
          <caption className="sr-only">{t('specs.severalAnswers.judged.caption')}</caption>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">{t('specs.severalAnswers.judged.answer')}</span></th>
              {judges.map((judge) => <th key={judge} scope="col">{t('specs.severalAnswers.judged.by', { key: judge })}</th>)}
              <th scope="col">{t('specs.severalAnswers.judged.sum')}</th>
            </tr>
          </thead>
          <tbody>
            {placed.map((a) => (
              <tr key={a.key} data-several-row={a.key}>
                <th scope="row"><Letter of={a.key} isBest={a.place === 1} /><span className="sr-only">{a.key}</span></th>
                {a.places.map((p) => <td key={p.judge}>{p.place ?? <span className="several-soft">{t(p.isOwn ? 'specs.severalAnswers.judged.own' : 'specs.severalAnswers.judged.noOrder')}</span>}</td>)}
                <td className="font-semibold">{a.sum}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="several-soft">{t(isOver(line) ? 'specs.severalAnswers.judged.none' : 'specs.severalAnswers.judged.coming')}</p>
      )}
      {isOver(line) && <p className="several-soft tabular-nums" data-several-cost={line.costUsd ?? ''}>{costLine(several, t, locale)}</p>}
    </section>
  )
}

/** The names of the models, what each step cost, when it was asked, and what all of them read. */
function Details({ several, locale }: { several: SeveralAnswers; locale: string }) {
  const { t } = useTranslation()
  const { answers, result, sources, sourcesLeftOut } = several
  return (
    <details className="several-details" data-several-details="">
      <summary>{t('specs.severalAnswers.details.title')}</summary>
      <div>
        <ul>
          {answers.map((a) => (
            <li key={a.key} data-several-model={a.key}>
              <Letter of={a.key} /><span className="sr-only">{t('specs.severalAnswers.answer.name', { key: a.key })}: </span>
              <span dir="auto">{t('specs.severalAnswers.details.over', { model: a.model, connection: a.connectionName })}</span>
              {[a.costUsd !== null && t('specs.severalAnswers.details.answer', { cost: costWords(a.costUsd, locale) }), a.judgementUsd !== null && t('specs.severalAnswers.details.judgement', { cost: costWords(a.judgementUsd, locale) })].filter(Boolean).map((words) => <span key={String(words)} className="several-soft tabular-nums">{words}</span>)}
            </li>
          ))}
        </ul>
        {result && <p>{t('specs.severalAnswers.details.joined', { cost: costWords(result.costUsd, locale) })}</p>}
        <p>{t('specs.severalAnswers.details.asked', { at: formatDateTime(several.askedAt, { locale }) })}. {t('specs.severalAnswers.details.most', { cost: costWords(several.mostUsd, locale) })}</p>
        <h3>{t('specs.severalAnswers.details.sources')}</h3>
        {sources.length === 0 ? <p>{t('specs.severalAnswers.details.noSources')}</p> : <ul className="several-lines">{sources.map((name, i) => <li key={i} dir="auto">{name}</li>)}</ul>}
        {sourcesLeftOut > 0 && <p>{t('specs.severalAnswers.details.leftOut', { count: sourcesLeftOut })}</p>}
      </div>
    </details>
  )
}

/** One answer in full, with what the others found wrong in it and how its own model judged. */
export function AnswerSheet({ several, answer: a, sheet, place, locale }: { several: SeveralAnswers; answer: SeveralAnswer; sheet: SheetRef; place: ChatPlace; locale: string }) {
  const { t } = useTranslation()
  const { answers, judgements, citations } = several
  const there = answers.filter((x) => x.state === 'done')
  const at = there.findIndex((x) => x.key === a.key)
  const beside = (by: number): SheetRef | null => (at !== -1 && there[at + by] ? { kind: ANSWER_SHEET, id: there[at + by]!.key } : null)
  const wrong = wrongIn(a.key, judgements)
  const own = judgements.find((j) => j.judge === a.key)
  const title = a.place === null ? t('specs.severalAnswers.sheet.title', { key: a.key }) : t('specs.severalAnswers.sheet.titlePlace', { key: a.key, place: t(PLACE_KEYS[a.place]!) })
  const by = (judge: string) => (judge === a.key ? t('specs.severalAnswers.sheet.itself') : t('specs.severalAnswers.sheet.by', { key: judge }))
  return (
    <SideSheet sheet={sheet} title={title} before={beside(-1)} after={beside(1)}>
      <div className="several-sheet" data-several-sheet={a.key}>
        {a.state === 'done' ? (
          <>
            <p className="several-card-head" dir="auto">{a.headline}</p>
            <AnswerMarkdown text={a.text} citations={citations} place={place} diagrams />
            {a.costUsd !== null && <p className="several-soft tabular-nums">{t('specs.severalAnswers.details.answer', { cost: costWords(a.costUsd, locale) })}</p>}
          </>
        ) : (
          <p>{t('specs.severalAnswers.answer.none')}</p>
        )}
        {judgements.length > 0 && a.state === 'done' && (
          <Part title={t('specs.severalAnswers.sheet.wrong')}>
            {wrong.length === 0 ? <p className="several-soft">{t('specs.severalAnswers.sheet.wrongNone')}</p> : (
              <ul className="several-lines" data-several-wrong={wrong.length}>
                {wrong.map(({ judge, what }, i) => <li key={i}><span className="font-medium">{by(judge)}:</span> <AnswerMarkdown text={what} citations={citations} place={place} /></li>)}
              </ul>
            )}
          </Part>
        )}
        {own && (
          <Part title={t('specs.severalAnswers.sheet.judged', { key: a.key })}>
            {own.failed ? <p className="several-soft">{t('specs.severalAnswers.sheet.judgedNot', { key: a.key })}</p> : own.why && <AnswerMarkdown text={own.why} citations={citations} place={place} />}
          </Part>
        )}
      </div>
    </SideSheet>
  )
}
