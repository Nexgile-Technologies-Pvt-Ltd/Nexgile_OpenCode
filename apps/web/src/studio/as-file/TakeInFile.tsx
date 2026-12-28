/**
 * The file that a person takes in, and everything that they have to know before anything of it is stored (FLW-8): what comes in, what stays
 * out and why, what is wrong with its place, and what becomes different in the project.
 */
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, FileUp } from 'lucide-react'
import { MOST_FILE_BYTES, type LeftOut, type TakenPackage } from '@nexgile/agent-spec/as-file'
import type { BpmnLeft } from '@nexgile/agent-spec/bpmn'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { FileProblem } from '@nexgile/agent-spec/files'
import { formatBytes, formatList, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { FindingLine } from '../canvas/Findings'
import { stepTitles } from '../changes/comparison'
import { Sentences, talkOf } from '../changes/InWords'
import { FOCUS, Reading, SaidHere } from '../changes/parts'
import { partsWord } from '../edit/things'
import { SUMMARY } from '../layout'
import { readFiles } from '../project/check'
import { DmnFound } from '../tables/DmnDialog'
import type { Judged } from './reading'
import { bpmnLeftWords, bpmnRefusedWords, refusedWords, saysTheSame } from './taking'
import type { Found, TakingIn } from './use-take-in'

const TAKES = '.zip,.tar.gz,.tgz,.gz,.tar,.bpmn,.dmn,.xml'
/** Names that stand in a list at once. The rest is counted. */
const MOST_NAMES = 200

const LIST = `flex max-h-60 min-w-0 flex-col gap-1.5 overflow-auto rounded-sm text-label-sm ${FOCUS}`

/** Names that somebody can read all of, folded in, so that a long list stands in nobody's way. */
function Names<One>({ words, of, name, open = false, children }: { words: string; of: readonly One[]; name: string; open?: boolean; children(one: One): ReactNode }) {
  const { t } = useTranslation()
  if (of.length === 0) return null
  return (
    <details className="min-w-0 text-label-sm" open={open} data-taken={name} data-count={of.length}>
      <summary className={SUMMARY}>{words}</summary>
      <ul role="list" tabIndex={0} aria-label={words} className={`${LIST} mt-1.5`}>
        {of.slice(0, MOST_NAMES).map((one, index) => <li key={index} className="min-w-0 wrap-anywhere">{children(one)}</li>)}
        {of.length > MOST_NAMES && <li>{t('studio.asFile.more', { count: of.length - MOST_NAMES, number: formatNumber(of.length - MOST_NAMES) })}</li>}
      </ul>
    </details>
  )
}

const PathName = ({ children }: { children: string }) => <bdi dir="ltr" className="font-mono">{children}</bdi>

function LeftOutLine({ of: { path, why, message } }: { of: LeftOut }) {
  const { t } = useTranslation()
  return <><PathName>{path}</PathName><span dir="auto" className="block text-secondary">{why === 'no_part' ? message : t(`studio.asFile.left.${why}`)}</span></>
}

function ProblemLine({ of: { file, message, line } }: { of: FileProblem }) {
  const { t } = useTranslation()
  return (
    <>
      <span dir="auto" className="block">{message}</span>
      {file !== '' && <span dir="ltr" className="block font-mono text-secondary">{line === undefined ? file : t('studio.canvas.place', { file, line: formatNumber(line) })}</span>}
    </>
  )
}

/** What the archive had beside the files of the package. */
function Beside({ taken: { left, renamed, hidden, wasRelease, folder } }: { taken: TakenPackage }) {
  const { t } = useTranslation()
  return (
    <>
      {wasRelease && <Notice tone="info">{t('studio.asFile.wasRelease')}</Notice>}
      {(folder !== '' || hidden > 0) && (
        <p className="text-label-sm text-secondary" data-taken-beside="">
          {[folder !== '' && t('studio.asFile.folder', { folder }), hidden > 0 && t('studio.asFile.hidden', { count: hidden, number: formatNumber(hidden) })].filter(Boolean).join(' ')}
        </p>
      )}
      <Names words={t('studio.asFile.leftOut', { count: left.length, number: formatNumber(left.length) })} of={left} name="left" open={left.length <= 5}>{(one) => <LeftOutLine of={one} />}</Names>
      <Names words={t('studio.asFile.renamed', { count: renamed.length, number: formatNumber(renamed.length) })} of={renamed} name="renamed">
        {({ from, to }) => <><PathName>{from}</PathName> {t('studio.asFile.becomes')} <PathName>{to}</PathName></>}
      </Names>
    </>
  )
}

/** The check of a draft: it may have mistakes, and the person knows of them before. */
function Mistakes({ judged: { findings, errors, warnings } }: { judged: Judged }) {
  const { t } = useTranslation()
  if (errors + warnings === 0) return <p className="flex min-w-0 items-start gap-2 text-label-sm" data-taken-check="ok"><CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[color:var(--success-text)]" />{t('studio.asFile.check.fine')}</p>
  const words = errors > 0 ? t('studio.asFile.check.errors', { count: errors, number: formatNumber(errors) }) : t('studio.asFile.check.warnings', { count: warnings, number: formatNumber(warnings) })
  return (
    <div className="flex min-w-0 flex-col gap-1" data-taken-check={errors > 0 ? 'errors' : 'warnings'}>
      <Names words={words} of={findings} name="findings" open={errors > 0}>{(finding) => <FindingLine finding={finding} />}</Names>
      {errors > 0 && <p className="text-label-sm text-secondary">{t('studio.asFile.check.draft')}</p>}
      {errors + warnings > findings.length && <p className="text-label-sm">{t('studio.asFile.check.first', { shown: formatNumber(findings.length), all: formatNumber(errors + warnings) })}</p>}
    </div>
  )
}

function Comparison({ judged, after }: { judged: Judged; after: PackageFiles }) {
  const { t } = useTranslation()
  const id = useId()
  const { comparison, deleted, otherName, name } = judged
  const titles = useMemo(() => stepTitles(readFiles(after).package.model), [after])
  const talk = useMemo(() => talkOf({ versions: [], touched: [] }, null), [])
  if (!comparison) return null
  const all = comparison.total.riskier + comparison.total.unclear + comparison.total.neutral + comparison.total.safer
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4 border-t border-border pt-4" data-taken-comparison={all}>
      <h3 id={id} className="text-label-lg font-semibold">{t('studio.asFile.different')}</h3>
      {otherName !== null && name !== null && <Notice><p data-taken-other-name="">{t('studio.asFile.otherName', { name, other: otherName })}</p></Notice>}
      {deleted.length > 0 && (
        <Notice>
          <Names words={t('studio.asFile.deletes', { count: deleted.length, number: formatNumber(deleted.length) })} of={deleted} name="deleted" open={deleted.length <= 5}>{(path) => <PathName>{path}</PathName>}</Names>
        </Notice>
      )}
      {saysTheSame(judged) && <p className="text-label" data-taken-same="">{t('studio.asFile.same')}</p>}
      {comparison.unreadable.length > 0 && <Notice>{t('studio.asFile.unreadable', { count: comparison.unreadable.length, files: formatList(comparison.unreadable.map(({ file }) => file)) })}</Notice>}
      {comparison.changes.length < all && <Notice tone="info">{t('studio.changes.note.first', { shown: formatNumber(comparison.changes.length), all: formatNumber(all) })}</Notice>}
      {comparison.changes.length === 0 && comparison.form.length > 0 && <p className="text-label">{t('studio.changes.note.sameMeaning')}</p>}
      <Sentences of={comparison} talk={talk} titles={titles} />
    </section>
  )
}

function Refusal({ found }: { found: Extract<Found, { is: 'refused' | 'failed' }> }) {
  const { t } = useTranslation()
  if (found.is === 'failed') {
    return (
      <div className="flex flex-col items-start gap-2" data-take-in-refused={found.why}>
        <Notice>{t(found.why === 'stopped' ? 'studio.asFile.failed.stopped' : 'studio.asFile.failed.unreadable')}</Notice>
        <SecondaryButton onClick={found.again}>{t('common.retry')}</SecondaryButton>
      </div>
    )
  }
  const { refused } = found
  const words = 'kind' in refused ? bpmnRefusedWords(t, refused) : refusedWords(t, refused)
  return (
    <div className="flex min-w-0 flex-col gap-2" data-take-in-refused={refused.why}>
      <Notice><p dir="auto" className="wrap-anywhere">{words}</p></Notice>
      {!('kind' in refused) && refused.why === 'files' && (
        <ul role="list" tabIndex={0} aria-label={words} className={LIST} data-taken-problems={refused.problems.length}>
          {refused.problems.slice(0, MOST_NAMES).map((problem, index) => <li key={index} className="min-w-0 wrap-anywhere"><ProblemLine of={problem} /></li>)}
        </ul>
      )}
    </div>
  )
}

function Flows({ found: { drawing: { flows, left, passed } } }: { found: Extract<Found, { is: 'flows' }> }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-taken-flows={flows.length}>
      <p className="font-medium">{flows.length === 0 ? t('studio.asFile.bpmn.nothing') : t('studio.asFile.bpmn.found', { count: flows.length, number: formatNumber(flows.length) })}</p>
      <ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-5">
        {flows.map(({ id, title, steps, notes }) => (
          <li key={id} dir="auto" className="wrap-anywhere" data-taken-flow={id}>
            <span className="font-medium">{title}</span>: {t('studio.asFile.bpmn.steps', { count: steps, number: formatNumber(steps) })}
            {notes.length > 0 && <>, {t('studio.asFile.bpmn.notes', { count: notes.length, number: formatNumber(notes.length) })}</>}
          </li>
        ))}
        {left.map((one: BpmnLeft, index) => <li key={`left-${index}`} dir="auto" className="wrap-anywhere" data-taken-flow-left={one.why}><span className="font-medium">{one.title}</span>: {bpmnLeftWords(t, one)}</li>)}
      </ul>
      {flows.length > 0 && <p className="text-secondary">{t('studio.asFile.bpmn.draft')}</p>}
      {passed.length > 0 && <p className="text-secondary" data-taken-passed="">{t('studio.asFile.bpmn.passed', { kinds: formatList(passed) })}</p>}
    </div>
  )
}

export function TakeInFile({ of: { found, choose, after, judged, isStopped, again }, disabled }: { of: TakingIn; disabled: boolean }) {
  const { t } = useTranslation()
  const picker = useRef<HTMLInputElement>(null)
  const hint = useId()
  const [isOver, setOver] = useState(false)
  const [isMany, setMany] = useState(false)
  const give = (files: readonly File[]) => {
    const [first] = files
    setMany(files.length > 1)
    if (first && !disabled && files.length === 1) choose(first)
  }
  const name = found.is === 'nothing' ? null : found.name
  return (
    <div className="flex min-w-0 flex-col gap-4" data-take-in={found.is} data-taken-ready={judged ? '' : undefined}>
      <div
        className={`flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-dashed border-[color:var(--border-control)] bg-sunken p-3 sm:p-4 ${isOver ? 'outline-2 outline-offset-2 outline-dashed outline-accent' : ''}`}
        onDragOver={(event) => {
          if (disabled || !event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setOver(true)
        }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(event) => {
          setOver(false)
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          give([...event.dataTransfer.files])
        }}
      >
        <SecondaryButton onClick={() => picker.current?.click()} disabled={disabled} aria-describedby={hint} className="gap-1.5" data-take-in-choose=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t(name === null ? 'studio.asFile.choose' : 'studio.asFile.chooseOther')}</SecondaryButton>
        <p id={hint} className="min-w-0 flex-1 basis-56 text-label-sm text-secondary">{t('studio.asFile.hint', { max: formatBytes(MOST_FILE_BYTES) })}</p>
        <input
          ref={picker} type="file" accept={TAKES} hidden tabIndex={-1} data-take-in-file=""
          onChange={({ target }) => {
            const files = [...(target.files ?? [])]
            // The same file can be chosen again, after somebody repaired it
            target.value = ''
            give(files)
          }}
        />
      </div>
      <SaidHere>
        {isMany && <p className="text-label-sm" data-take-in-many="">{t('studio.asFile.oneOnly')}</p>}
        {name !== null && found.is !== 'being_read' && <p dir="auto" className="text-label font-medium wrap-anywhere" data-taken-name="">{t('studio.asFile.read', { name })}</p>}
      </SaidHere>
      {found.is === 'being_read' && <Reading text={t('studio.asFile.reading', { name: found.name })} />}
      {(found.is === 'refused' || found.is === 'failed') && <Refusal found={found} />}
      {found.is === 'tables' && (
        <div className="flex min-w-0 flex-col gap-3">
          <DmnFound found={found.found} />
          {found.found.ok && found.found.tables.length > 0 && <p className="text-label-sm text-secondary">{t('studio.asFile.tables')}</p>}
        </div>
      )}
      {found.is === 'flows' && <Flows found={found} />}
      {after && judged && (
        <div className="flex min-w-0 flex-col gap-3" data-taken-files={after.size}>
          {found.is === 'package' && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-label">{t('studio.asFile.comesIn', { count: after.size, number: formatNumber(after.size) })}</p>
              <ul role="list" className="flex min-w-0 flex-wrap gap-1.5 text-label-sm" data-taken-parts="">
                {judged.parts.map(({ part, count }) => <li key={part} className="rounded-full border border-border bg-raised px-2.5 py-0.5" data-taken-part={part}>{partsWord(t, part)} <span className="text-secondary tabular-nums">{formatNumber(count)}</span></li>)}
              </ul>
            </div>
          )}
          {found.is === 'package' && <Beside taken={found.taken} />}
          <Mistakes judged={judged} />
          <Comparison judged={judged} after={after} />
        </div>
      )}
      {after && !judged && !isStopped && <Reading text={t('studio.asFile.looking')} />}
      {isStopped && (
        <div className="flex flex-col items-start gap-2" data-take-in-refused="stopped">
          <Notice>{t('studio.asFile.failed.stopped')}</Notice>
          <SecondaryButton onClick={again}>{t('common.retry')}</SecondaryButton>
        </div>
      )}
    </div>
  )
}
