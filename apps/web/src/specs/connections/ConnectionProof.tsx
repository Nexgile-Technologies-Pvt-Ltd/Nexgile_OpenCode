/**
 * What proves the line of a requirement (LNK-3), on the page of a box: the words of a meeting with who said them and when, and the recording
 * from there; the last run of a test with its comment and its evidence; the lines of code that a rule rests on.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Play } from 'lucide-react'
import type { ConnectionWords, Connections, OpenConnectionNode, RequirementSourceCode, TestCaseExecution, TestExecution } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ItemAttachmentsView, useItemAttachments } from '../items/ItemAttachments'
import { recordingPath } from '../knowledge/FileRecording'
import { knowledgeFilePath, testRunPath } from '../paths'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { CodeLines } from '../sources/CodeLines'
import { dayWords, idOfRef, relationsOf, RESULT_KEYS, type WordsAt } from './connections-model'
import { useRead, WhenRead, type Reading } from './use-read'

interface At {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  client: SpecsClient
}

// ── what was said ───────────────────────────────────────────────────────────

/** The sentences of a knowledge file, in the order they were said. */
export function SaidWords({ at, fileId, said, hasPage, words }: { at: At; fileId: string; said: readonly ConnectionWords[]; hasPage: boolean; words: WordsAt }) {
  const { t } = words
  const isMeeting = said.some((one) => one.second !== undefined)
  const recording = useRead(isMeeting ? fileId : null, () => at.client.call('specs.knowledge.get', { params: { orgId: at.orgId, fileId } }).then(({ file }) => file.recording ?? null))
  const kept = recording.status === 'ready' ? recording.value : null
  const canPlay = kept?.isKept === true && kept.state === 'written'
  return (
    <div className="flex min-w-0 flex-col gap-3" data-detail-said={said.length}>
      {said.map((one) => (
        <figure key={one.passage} className="flex min-w-0 flex-col gap-1.5">
          <blockquote className="border-s-2 border-accent ps-3 wrap-anywhere" dir="auto" data-detail-quote="">{one.quote}</blockquote>
          {one.second !== undefined && (
            <figcaption className="ps-3 text-muted-foreground" data-detail-minute={one.second}>
              {one.speaker ? t('specs.connections.said.by', { name: one.speaker, time: clockOf(one.second) }) : t('specs.connections.said.unknown', { time: clockOf(one.second) })}
            </figcaption>
          )}
          <span className="flex flex-wrap items-center gap-2 ps-3 empty:hidden" data-print-hide="">
            {canPlay && one.second !== undefined && <Recording path={recordingPath(at.orgId, fileId)} second={one.second} />}
            {/* one sentence has the link of the page itself */}
            {said.length > 1 && hasPage && (
              <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, fileId, { passage: one.passage })} className="connections-action" data-detail-line-open="">
                <FileText aria-hidden="true" className="size-4 shrink-0" />
                {t('specs.connections.detail.openLine')}
              </ShellLink>
            )}
          </span>
        </figure>
      ))}
      {kept && !kept.isKept && <p className="text-muted-foreground" data-detail-recording="gone">{t('specs.connections.said.notKept')}</p>}
    </div>
  )
}

/** The recording from this sentence on. Nothing of it is read before the press. */
function Recording({ path, second }: { path: string; second: number }) {
  const { t } = useTranslation()
  const [state, setState] = useState<'closed' | 'open' | 'failed'>('closed')
  const player = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (state === 'open') player.current?.focus()
  }, [state])
  if (state === 'open')
    return (
      // the words that are said stand above it
      <audio ref={player} className="connections-player" controls autoPlay tabIndex={0} src={`${path}#t=${second}`} aria-label={t('specs.connections.said.player')} onError={() => setState('failed')} data-detail-player={second} />
    )
  return (
    <>
      <button type="button" className="connections-action" onClick={() => setState('open')} data-detail-play={second}>
        <Play aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.connections.said.play', { time: clockOf(second) })}
      </button>
      {state === 'failed' && <span role="alert" data-detail-player-failed="">{t('specs.connections.said.failed')}</span>}
    </>
  )
}

// ── the last run of a test ──────────────────────────────────────────────────

const isTelling = (result: TestCaseExecution['result']): result is keyof typeof RESULT_KEYS => result in RESULT_KEYS

/** The run that a test's box speaks of: the one with this time, else the newest that says something. */
export function lastRunOf(runs: readonly TestCaseExecution[], at: string | null): TestCaseExecution | null {
  const telling = runs.filter((run) => isTelling(run.result))
  return telling.find((run) => at !== null && run.finishedAt !== null && Date.parse(run.finishedAt) === Date.parse(at)) ?? telling[0] ?? null
}

export function LastRun({ at, node, words }: { at: At; node: OpenConnectionNode; words: WordsAt }) {
  const { t } = words
  const when = node.fact?.code === 'result' ? node.fact.at : null
  const caseId = idOfRef(node.ref)
  const reading = useRead(when === null ? null : `${caseId} ${when}`, async () => {
    const { items } = await at.client.call('specs.testCases.executions', { params: { orgId: at.orgId, caseId }, query: { limit: 50 } })
    const run = lastRunOf(items, when)
    return run && (await at.client.call('specs.testExecutions.get', { params: { orgId: at.orgId, executionId: run.id } })).execution
  })
  if (when === null) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" data-detail-run="">
      <h4 className="font-semibold">{t('specs.connections.run.title')}</h4>
      <WhenRead reading={reading}>{(run) => (run ? <Run at={at} run={run} words={words} /> : <p className="text-muted-foreground">{t('specs.connections.run.gone')}</p>)}</WhenRead>
    </section>
  )
}

function Run({ at, run, words }: { at: At; run: TestExecution; words: WordsAt }) {
  const { t } = words
  const { view } = useItemAttachments({ orgId: at.orgId, projectId: at.projectId, itemId: run.id, itemKey: run.id, client: at.client, targetType: 'test_execution' })
  const who = run.recordedBy?.name ?? run.tester?.name ?? null
  const result = t(RESULT_KEYS[isTelling(run.result) ? run.result : 'blocked'], { day: run.finishedAt ? dayWords(run.finishedAt, words) : '' }).trim()
  return (
    <>
      <p className="wrap-anywhere" data-detail-run-result={run.result}>{who === null ? t('specs.connections.run.result', { result, run: run.runName }) : t('specs.connections.run.resultBy', { result, run: run.runName, name: who })}</p>
      {run.comment !== '' && <blockquote className="border-s-2 border-border ps-3 whitespace-pre-wrap wrap-anywhere" dir="auto" data-detail-run-comment="">{run.comment}</blockquote>}
      {view.items?.length === 0 && !view.loadFailed ? <p className="text-muted-foreground" data-detail-evidence="0">{t('specs.connections.run.noEvidence')}</p> : <div data-detail-evidence={view.items?.length}><ItemAttachmentsView {...view} canWrite={false} headingKey="specs.tests.execution.evidence" preview /></div>}
      <ShellLink href={testRunPath(at.orgSlug, at.projectKey, run.runId, `?execution=${encodeURIComponent(run.id)}`)} className="connections-action self-start" data-detail-run-open="">
        <FileText aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.connections.run.open')}
      </ShellLink>
    </>
  )
}

// ── the lines of code ───────────────────────────────────────────────────────

/** So many places of a text are asked for the lines they rest on. */
const PLACES_MAX = 5

/** The lines of a file that the places of the answer rest on; empty for a file that a text only links to. */
export function useCodePlaces(at: At, answer: Connections, node: OpenConnectionNode): Reading<RequirementSourceCode[]> {
  const places = node.kind !== 'code' ? [] : relationsOf(answer, node.ref).flatMap(({ node: { place }, edge }) => (place.documentId ? (place.anchor ? [place.anchor] : (edge.places ?? [])).map((anchor) => ({ documentId: place.documentId!, anchor })) : [])).slice(0, PLACES_MAX)
  return useRead(places.length === 0 ? null : `${node.ref} ${places.map((p) => `${p.documentId}/${p.anchor}`).join(' ')}`, async () => {
    const lists = await Promise.all(places.map(({ documentId, anchor }) => at.client.call('specs.sources.list', { params: { orgId: at.orgId, documentId }, query: { anchor } })))
    const found = lists.flatMap(({ items }) => items.flatMap(({ code }) => (code && code.path === node.place.path ? [code] : [])))
    return [...new Map(found.map((code) => [`${code.repository} ${code.lineFrom} ${code.lineTo} ${code.commit}`, code])).values()]
  })
}

export function CodePlaces({ reading }: { reading: Reading<RequirementSourceCode[]> }) {
  return (
    <WhenRead reading={reading} rows={4}>
      {(places) => (places.length === 0 ? null : (
        <div className="flex min-w-0 flex-col gap-3" data-detail-code={places.length}>
          {places.map((code) => <div key={`${code.lineFrom} ${code.lineTo} ${code.commit}`} className="flex min-w-0 flex-col gap-1.5"><CodeLines code={code} onStillRight={null} busy={false} /></div>)}
        </div>
      ))}
    </WhenRead>
  )
}
