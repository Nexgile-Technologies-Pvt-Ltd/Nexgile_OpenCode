/**
 * What proves the line of a requirement (LNK-3), on the page of a box: the words of a meeting with who said them and when, and the recording
 * from there; the last run of a test with its comment and its evidence; the lines of code that a rule rests on.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Play } from 'lucide-react'
import type { ConnectionWords, Connections, OpenConnectionNode, RequirementSourceCode, TestCaseExecution, TestExecution } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ItemAttachmentsView, useItemAttachments } from '../items/ItemAttachments'
import { recordingPath } from '../knowledge/FileRecording'
import { knowledgeFilePath, testRunPath } from '../paths'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { pageAt } from '../every-page'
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
  const id = useId()
  const isMeeting = said.some((one) => one.second !== undefined)
  const recording = useRead(isMeeting ? fileId : null, () => at.client.call('specs.knowledge.get', { params: { orgId: at.orgId, fileId } }).then(({ file }) => file.recording ?? null))
  const kept = recording.status === 'ready' ? recording.value : null
  const canPlay = kept?.isKept === true && kept.state === 'written'
  return (
    <div className="flex min-w-0 flex-col gap-3" data-detail-said={said.length}>
      {said.map((one, i) => (
        <figure key={one.passage} className="flex min-w-0 flex-col gap-1.5">
          <blockquote id={`${id}-${i}`} className="border-s-2 border-accent ps-3 wrap-anywhere" dir="auto" data-detail-quote="">{one.quote}</blockquote>
          {one.second !== undefined && (
            <figcaption className="ps-3 text-muted-foreground" data-detail-minute={one.second}>
              {one.speaker ? t('specs.connections.said.by', { name: one.speaker, time: clockOf(one.second) }) : t('specs.connections.said.unknown', { time: clockOf(one.second) })}
            </figcaption>
          )}
          <span className="flex flex-wrap items-center gap-2 ps-3 empty:hidden" data-print-hide="">
            {canPlay && one.second !== undefined && <Recording path={recordingPath(at.orgId, fileId)} second={one.second} saidId={`${id}-${i}`} />}
            {/* one sentence has the link of the page itself */}
            {said.length > 1 && hasPage && (
              <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, fileId, { passage: one.passage })} aria-describedby={`${id}-${i}`} className="connections-action" data-detail-line-open="">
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
function Recording({ path, second, saidId }: { path: string; second: number; /** The sentence above it. */ saidId: string }) {
  const { t } = useTranslation()
  const [state, setState] = useState<'closed' | 'open' | 'failed'>('closed')
  const player = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (state === 'open') player.current?.focus()
  }, [state])
  if (state === 'open')
    return (
      // the words that are said stand above it
      <audio ref={player} className="connections-player" controls autoPlay tabIndex={0} src={`${path}#t=${second}`} aria-label={t('specs.connections.said.player')} aria-describedby={saidId} onError={() => setState('failed')} data-detail-player={second} />
    )
  return (
    <>
      <button type="button" aria-describedby={saidId} className="connections-action" onClick={() => setState('open')} data-detail-play={second}>
        <Play aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.connections.said.play', { time: clockOf(second) })}
      </button>
      {state === 'failed' && <span role="alert" data-detail-player-failed="">{t('specs.connections.said.failed')}</span>}
    </>
  )
}

// ── the last run of a test ──────────────────────────────────────────────────

const isTelling = (result: TestCaseExecution['result']): result is keyof typeof RESULT_KEYS => result in RESULT_KEYS

const isOf = (run: TestCaseExecution | null, at: string | null): boolean => at !== null && run !== null && run.finishedAt !== null && Date.parse(run.finishedAt) === Date.parse(at)

/** The run that a test's box speaks of: the one with this time, else the newest that says something. */
export function lastRunOf(runs: readonly TestCaseExecution[], at: string | null): TestCaseExecution | null {
  const telling = runs.filter((run) => isTelling(run.result))
  return telling.find((run) => isOf(run, at)) ?? telling[0] ?? null
}

/** The same of all pages. They come by the day a run was made, so both can stand behind many others. */
export async function findLastRun(read: (cursor: string | undefined) => Promise<{ items: readonly TestCaseExecution[]; nextCursor: string | null }>, at: string | null): Promise<TestCaseExecution | null> {
  let newest: TestCaseExecution | null = null
  for (let cursor: string | undefined; ; ) {
    const { items, nextCursor } = await read(cursor)
    const run = lastRunOf(items, at)
    if (isOf(run, at)) return run
    newest ??= run
    if (nextCursor === null || nextCursor === cursor) return newest
    cursor = nextCursor
  }
}

export function LastRun({ at, node, words }: { at: At; node: OpenConnectionNode; words: WordsAt }) {
  const { t } = words
  const when = node.fact?.code === 'result' ? node.fact.at : null
  const caseId = idOfRef(node.ref)
  const reading = useRead(when === null ? null : `${caseId} ${when}`, async () => {
    const run = await findLastRun((cursor) => at.client.call('specs.testCases.executions', { params: { orgId: at.orgId, caseId }, query: pageAt(cursor, 100) }), when)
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
export const PLACES_MAX = 5

/** The places of the answer's texts that rest on a file, each once. */
export function codePlacesOf(answer: Connections, node: OpenConnectionNode): { documentId: string; anchor: string }[] {
  if (node.kind !== 'code') return []
  const all = relationsOf(answer, node.ref).flatMap(({ node: { place }, edge }) => (place.documentId ? (place.anchor ? [place.anchor] : (edge.places ?? [])).map((anchor) => ({ documentId: place.documentId!, anchor })) : []))
  return [...new Map(all.map((p) => [`${p.documentId}/${p.anchor}`, p])).values()]
}

/** The lines of a file that the first places of the answer rest on; empty for a file that a text only links to. */
export function useCodePlaces(at: At, answer: Connections, node: OpenConnectionNode): Reading<RequirementSourceCode[]> {
  const places = codePlacesOf(answer, node).slice(0, PLACES_MAX)
  return useRead(places.length === 0 ? null : `${node.ref} ${places.map((p) => `${p.documentId}/${p.anchor}`).join(' ')}`, async () => {
    const lists = await Promise.all(places.map(({ documentId, anchor }) => at.client.call('specs.sources.list', { params: { orgId: at.orgId, documentId }, query: { anchor } })))
    const found = lists.flatMap(({ items }) => items.flatMap(({ code }) => (code && code.path === node.place.path ? [code] : [])))
    return [...new Map(found.map((code) => [`${code.repository} ${code.lineFrom} ${code.lineTo} ${code.commit}`, code])).values()]
  })
}

/** `isPart`: more places rest on the file than were read. */
export function CodePlaces({ reading, isPart }: { reading: Reading<RequirementSourceCode[]>; isPart: boolean }) {
  const { t } = useTranslation()
  return (
    <WhenRead reading={reading} rows={4}>
      {(places) => (places.length === 0 ? null : (
        <div className="flex min-w-0 flex-col gap-3" data-detail-code={places.length}>
          {places.map((code) => <div key={`${code.lineFrom} ${code.lineTo} ${code.commit}`} className="flex min-w-0 flex-col gap-1.5"><CodeLines code={code} onStillRight={null} busy={false} /></div>)}
          {isPart && <p className="text-muted-foreground" data-detail-code-part="">{t('specs.connections.detail.firstPlaces', { count: PLACES_MAX })}</p>}
        </div>
      ))}
    </WhenRead>
  )
}
