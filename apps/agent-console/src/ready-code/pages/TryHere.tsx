/** "Try it here" (TLK-3): sends the same as the example, as the person who is signed in, and shows the request and the answer as a program sees them. */
import { useEffect, useId, useRef, useState } from 'react'
import { type CodeWish, hookFor, jsonOf, madeUpFile, saidTo, treeOf } from '@nexgile/agent-spec/program-code'
import { ApiError } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Own } from '../own-values.ts'
import { type Attempt, newAttempt, type ToTry, tryIt, type Went } from '../try.ts'
import { AskThem, type ReadyProps } from './parts.tsx'

const BOX = 'rounded-md border px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere [font-variant-ligatures:none]'
/** HTTP/2 sends only the number. */
const STATUS: Readonly<Record<number, string>> = { 200: '200 OK', 201: '201 Created', 202: '202 Accepted' }
/** `unsure`: nobody knows whether it has begun. `cut`: it has, and the rest did not come. */
type Problem = { kind: 'refused'; error: ApiError } | { kind: 'unsure' | 'cut' }

export function TryHere({ area, me, facts, found, wish, own }: ReadyProps & { wish: CodeWish; own: Own }) {
  const { client, openStream, texts: { t, language } } = useConsole()
  const id = useId()
  const [went, setWent] = useState<Went | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const going = useRef<AbortController | null>(null)
  const attempt = useRef<Attempt | null>(null)
  useEffect(() => () => going.current?.abort(), [])
  const { way } = wish
  const isAgent = facts.kind === 'agent'
  const { tree, files } = facts.input ? treeOf(facts.input, { ...(wish.values && { values: wish.values }), withFile: way === 'file' }) : { tree: null, files: [] }
  const answer = way === 'answer' && facts.question ? treeOf(facts.question.form, { ...(wish.answer && { values: wish.answer }) }) : null

  if (isAgent ? !found.may.talk : found.may.startWith === null) {
    const isForNobody = !isAgent && facts.starts.manual.length === 0
    return <p className="text-label text-secondary">{t(isForNobody ? 'readyCode.try.onlyPrograms' : isAgent ? 'readyCode.try.notYou.agent' : 'readyCode.try.notYou.workflow')}{!isForNobody && <AskThem names={found.administrators} />}</p>
  }
  if (files.some(({ bytes }) => bytes === null)) return <p className="text-label text-secondary">{t('readyCode.try.ownFile')}</p>

  const press = async (): Promise<void> => {
    if (going.current) return
    const stop = (going.current = new AbortController())
    setBusy(true)
    setProblem(null)
    setWent(null)
    const asked: ToTry = {
      area: area.id, of: facts, way, connections: { ...facts.connections, ...wish.connections },
      ...(isAgent
        ? { say: { ...saidTo(facts, wish), file: way === 'file' ? { field: null, ...madeUpFile(undefined, 1) } : null } }
        : { start: { trigger: found.may.startWith!, files, input: (numberOf) => jsonOf(tree!, numberOf) as Record<string, unknown>, hook: way === 'told' ? wish.hook?.trim() || hookFor(facts) : null, answer: answer && answer.files.length === 0 ? (jsonOf(answer.tree, () => '') as Record<string, unknown>) : null } }),
    }
    let hasBegun = false
    const mine = (attempt.current ??= newAttempt())
    const show = (now: Went): void => {
      hasBegun = now.run !== null || now.conversation !== null
      setWent(now)
    }
    try {
      await tryIt(asked, { client, openStream, signal: stop.signal }, show, mine)
      attempt.current = null
    } catch (error) {
      if (stop.signal.aborted) return
      const isUnsure = !(error instanceof ApiError) && !hasBegun
      attempt.current = isUnsure ? { ...mine, isAgain: true } : null
      setProblem(error instanceof ApiError ? { kind: 'refused', error } : { kind: isUnsure ? 'unsure' : 'cut' })
    } finally {
      going.current = null
      if (!stop.signal.aborted) setBusy(false)
    }
  }
  const isUnclear = own.unclear.input.length + own.unclear.answer.length > 0
  const seconds = went?.ms == null ? null : `${new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(went.ms / 1000)} s`
  const error = problem?.kind === 'refused' ? problem.error : null
  // whoever is signed out is told so in words, and everything else is shown as a program gets it
  const isSignedOut = error?.status === 401
  const lines = error && !isSignedOut ? [...(went?.lines ?? []), { event: 'error', data: JSON.stringify({ code: error.code, message: error.message, ...(error.reason !== null && { reason: error.reason }), ...(error.fields.length > 0 && { fields: error.fields }), requestId: error.requestId }) }] : (went?.lines ?? [])
  const end = went?.end ?? null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button look="main" disabled={isBusy || isUnclear} onClick={() => void press()}>{t('readyCode.try')}</Button>
        <span className="min-w-0 text-label text-secondary wrap-anywhere">{t('readyCode.try.as', { name: visible(me.name) })} {t(isAgent ? 'readyCode.try.real.agent' : 'readyCode.try.real.workflow')}</span>
      </div>
      {went?.request && (
        <section aria-labelledby={id} data-press-result="" className="space-y-2">
          <h2 id={id} className="sr-only">{t('readyCode.try.what')}</h2>
          <details>
            <summary className="min-h-6 cursor-pointer text-label underline underline-offset-2 pointer-coarse:min-h-11">{t('readyCode.try.request')}</summary>
            <pre className={`${BOX} mt-2 bg-paper`}><code>{`${went.request.line}\n${visible(went.request.body)}`}</code></pre>
          </details>
          <div role="group" aria-label={t('readyCode.try.answer')} className={`${BOX} bg-paper`}>
            <p>{[went.status !== null && (STATUS[went.status] ?? went.status), seconds, isBusy && t('readyCode.try.works')].filter(Boolean).join(' · ')}</p>
            <ol>
              {lines.map((line, index) => (
                <li key={index} className="grid gap-x-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
                  <span>{`event: ${line.event}`}</span>
                  <span>{`data: ${visible(line.data)}`}</span>
                </li>
              ))}
            </ol>
          </div>
          {!isBusy && (went.run !== null || went.conversation !== null) && (
            <p className="text-label">
              {went.isHidden && `${t('readyCode.try.hidden')} `}
              {went.isOld && `${t('readyCode.try.old')} `}
              {end !== null && end !== 'over' && `${t(`readyCode.try.end.${end}`)} `}
              <Link to={went.conversation !== null ? areaPath(area.id, 'conversations', went.conversation) : areaPath(area.id, 'runs', went.run!)} className="font-medium underline underline-offset-2">
                {t(went.conversation !== null ? 'readyCode.try.toTalk' : 'readyCode.try.toRun')}
              </Link>
            </p>
          )}
        </section>
      )}
      <Said className="sr-only">{!isBusy && end !== null && problem === null && t('readyCode.try.done')}</Said>
      <div role="alert" className="empty:hidden">
        {problem && !isSignedOut && <p className="text-label font-medium text-destructive">{t(`readyCode.try.${problem.kind}`)}</p>}
      </div>
      {isSignedOut && <ErrorNotice error={error!} />}
    </div>
  )
}
