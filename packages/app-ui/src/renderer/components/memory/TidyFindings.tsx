/**
 * What the look through the notes proposes (WIS-7): the notes that contradict each other as one card after the other, and one row for each of the rest. Each
 * proposal shows the notes themselves with their day and writer, and the reason. A yes is a press; words are typed in place, over the proposal.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import type { TidyAnswer, TidyEvidence, TidyKind, TidyNote, TidyView } from '@nexgile/shared/memory/tidy/types'
import { useMoreLines } from '@nexgile/ui/page-search'
import { Info_Badge } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { Named, useDay, useWrittenBy } from './note-words'

export type Finding = TidyView['findings'][number]
export interface FindingsProps {
  findings: readonly Finding[]
  about: TidyView['about']
  /** Whether the person may decide. */
  mayDecide: boolean
  /** Whether they may also write a note, or let one through that looks like an order. */
  mayWrite: boolean
  /** The finding that is answered now. */
  busy: string | null
  /** True: it is done. */
  onAnswer: (finding: Finding, answer: TidyAnswer, text?: string) => Promise<boolean>
  /** What was typed before a new sign-in or a reload. */
  typed: { get(id: string): string | undefined; set(id: string, text: string | null): void }
}

/** The kinds in the order of the page; notes that contradict each other stand above them. */
const ROWS = ['twice', 'gone', 'over', 'dead_line', 'unused', 'order'] as const satisfies readonly TidyKind[]
const ROWS_AT_A_TIME = 20

/** "`package.json` has Vitest and no Jest." */
export function Evidence({ evidence }: { evidence: TidyEvidence }): ReactNode {
  const { t, i18n } = useTranslation()
  const day = useDay()
  const list = (names: readonly string[]) => new Intl.ListFormat(i18n.resolvedLanguage, { type: 'conjunction' }).format(names)
  if (evidence.kind === 'packages') {
    const { file, has, lacks } = evidence
    return <Named names={[file]} text={has.length === 0 ? t('memoryTidy.why.lacks', { file, lacks: list(lacks) }) : lacks.length === 0 ? t('memoryTidy.why.has', { file, has: list(has) }) : t('memoryTidy.why.packages', { file, has: list(has), lacks: list(lacks) })} />
  }
  if (evidence.kind === 'missing') {
    const { what, name, at } = evidence
    return <Named names={[name]} text={at ? t('memoryTidy.why.deleted', { name, day: day(at) }) : t(({ file: 'memoryTidy.why.noFile', command: 'memoryTidy.why.noCommand', link: 'memoryTidy.why.noLink', setting: 'memoryTidy.why.noSetting' } as const)[what], { name })} />
  }
  if (evidence.kind === 'until') return t('memoryTidy.why.until', { day: day(evidence.day) })
  if (evidence.kind === 'words') return t('memoryTidy.quote', { text: evidence.text })
  return t('memoryTidy.why.model', { text: evidence.text })
}

/** One note: its words in quotes, its day and its writer. */
export function NoteCard({ note, about, bold }: { note: TidyNote; about: TidyView['about']; bold?: string }) {
  const { t } = useTranslation()
  const by = useWrittenBy()(note, about[note.id])
  const isLong = note.text.length > 600
  const [isWhole, setIsWhole] = useState(false)
  return (
    <div className="rounded-md bg-fill-hover px-3 py-2.5 text-label text-foreground" dir="auto" data-tidy-note="">
      <p className="whitespace-pre-wrap wrap-anywhere">
        <Named as="strong" names={bold ? [bold] : []} text={t('memoryTidy.quote', { text: isLong && !isWhole ? `${note.text.slice(0, 600)}…` : note.text })} />
        {by && <span className="text-label-sm text-secondary"> {by}</span>}
      </p>
      {isLong && <Button variant="link" size="sm" onClick={() => setIsWhole(before => !before)}>{t(isWhole ? 'memoryTidy.less' : 'memoryTidy.whole')}</Button>}
    </div>
  )
}

/** The words of a joined or a corrected note. Escape and Cancel close it and forget them. */
function Words({ id, from, label, save, isBusy, typed, onSave, onClose }: {
  id: string; from: string; label: string; save: string; isBusy: boolean; typed: FindingsProps['typed']; onSave: (text: string) => void; onClose: () => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(() => typed.get(id) ?? from)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { field.current?.focus() }, [])
  const close = () => { typed.set(id, null); onClose() }
  const send = () => { if (text.trim() && !isBusy) onSave(text.trim()) }
  return (
    <form className="space-y-2" data-closes-on-escape="" onSubmit={(event) => { event.preventDefault(); send() }}>
      <label className="block space-y-1.5">
        <span className="text-label-sm font-medium text-secondary">{label}</span>
        <Textarea
          ref={field}
          dir="auto"
          value={text}
          maxLength={20_000}
          rows={Math.min(10, Math.max(3, text.split('\n').length + 1))}
          onChange={(event) => { setText(event.target.value); typed.set(id, event.target.value) }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.stopPropagation(); close() }
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send() }
          }}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="md" aria-disabled={isBusy} disabled={!text.trim()}>{isBusy ? t('common.saving') : save}</Button>
        <Button type="button" variant="secondary" size="md" onClick={close}>{t('common.cancel')}</Button>
      </div>
    </form>
  )
}

const Card = ({ children, className, ...rest }: { children: ReactNode; className?: string; 'data-testid'?: string; 'aria-labelledby'?: string }) => (
  <div role="group" className={cn('rounded-lg bg-raised p-4 shadow-elev-1 wrap-anywhere', className)} {...rest}>{children}</div>
)

/** The notes that contradict each other, one pair at a time. */
export function Contradictions({ findings, about, mayDecide, mayWrite, busy, onAnswer, typed }: FindingsProps) {
  const { t } = useTranslation()
  const title = useId()
  const [at, setAt] = useState(() => Math.max(0, findings.findIndex(({ id }) => typed.get(id) !== undefined)))
  const index = Math.min(at, findings.length - 1)
  const finding = findings[index]!
  const [writes, setWrites] = useState<string | null>(() => (typed.get(finding.id) === undefined ? null : finding.id))
  const change = useRef<HTMLButtonElement>(null)
  const [older, newer] = [finding.notes[0]!, finding.notes.at(-1)!]
  const isBusy = busy === finding.id
  const go = (to: number) => { setAt(to); setWrites(null) }
  return (
    <Card data-testid="tidy-contradictions" aria-labelledby={title}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 id={title} className="text-label font-semibold text-foreground">{t('memoryTidy.kinds.contradiction')}</h4>
        <div className="flex items-center gap-1">
          {findings.length > 1 && <IconButton size="sm" aria-label={t('memoryTidy.before')} disabled={index === 0} icon={<ChevronLeft className="size-3.5" />} onClick={() => go(index - 1)} />}
          <Info_Badge role="status" data-testid="tidy-which">{t('memoryTidy.which', { at: index + 1, of: findings.length })}</Info_Badge>
          {findings.length > 1 && <IconButton size="sm" aria-label={t('memoryTidy.next')} disabled={index === findings.length - 1} icon={<ChevronRight className="size-3.5" />} onClick={() => go(index + 1)} />}
        </div>
      </div>
      <div className="space-y-2">
        {finding.notes.map((note, which) => <NoteCard key={note.id} note={note} about={about} {...(finding.differ && (which === 0 || which === 1) ? { bold: finding.differ[which] } : {})} />)}
      </div>
      {finding.evidence && <p className="mt-3 text-label text-foreground"><Evidence evidence={finding.evidence} /></p>}
      {mayDecide && (
        <div className="mt-3">
          {writes === finding.id ? (
            <Words
              key={finding.id} id={finding.id} from={newer.text} label={t('memoryTidy.oneNote')} save={t('common.save')} isBusy={isBusy} typed={typed}
              onSave={(text) => void onAnswer(finding, 'correct', text).then((isDone) => { if (isDone) setWrites(null) })}
              onClose={() => { setWrites(null); requestAnimationFrame(() => change.current?.focus()) }}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="md" aria-disabled={isBusy} onClick={() => void onAnswer(finding, 'keep_newer')}>{t((older.writtenAt ?? 0) < (newer.writtenAt ?? 0) ? 'memoryTidy.keepNewer' : 'memoryTidy.keepLower')}</Button>
              <Button variant="secondary" size="md" aria-disabled={isBusy} onClick={() => void onAnswer(finding, 'keep')}>{t('memoryTidy.keepBoth')}</Button>
              {mayWrite && <Button ref={change} variant="secondary" size="md" aria-disabled={isBusy} onClick={() => setWrites(finding.id)}>{t('memoryTidy.change')}</Button>}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

interface RowOf { key: string; kind: (typeof ROWS)[number]; findings: Finding[] }

/** Notes that were not used are one row; every other finding is a row of its own. */
export const rowsOf = (findings: readonly Finding[]): RowOf[] => ROWS.flatMap((kind): RowOf[] => {
  const those = findings.filter(one => one.kind === kind)
  return kind === 'unused' ? (those.length > 0 ? [{ key: 'unused', kind, findings: those }] : []) : those.map(one => ({ key: one.id, kind, findings: [one] }))
})

const TITLES = {
  twice: 'memoryTidy.kinds.twice', gone: 'memoryTidy.kinds.gone', over: 'memoryTidy.kinds.over', dead_line: 'memoryTidy.kinds.dead_line', unused: 'memoryTidy.kinds.unused', order: 'memoryTidy.kinds.order',
} as const

export function Rows(props: FindingsProps & { end: ReactNode }) {
  const { t } = useTranslation()
  const { findings, typed } = props
  const rows = rowsOf(findings)
  const [open, setOpen] = useState<string | null>(() => rows.find(row => row.findings.some(({ id }) => typed.get(id) !== undefined))?.key ?? null)
  const [most, setMost] = useMoreLines(ROWS_AT_A_TIME)
  const list = useRef<HTMLUListElement>(null)
  // The row of an answered finding goes: the focus moves on to the one in its place, not to the start of the page
  const isAt = useRef(-1)
  useLayoutEffect(() => {
    if (isAt.current < 0 || (document.activeElement && document.activeElement !== document.body)) return
    const heads = list.current?.querySelectorAll<HTMLElement>('[data-tidy-head]')
    heads?.[Math.min(isAt.current, heads.length - 1)]?.focus()
    isAt.current = -1
  }, [findings.length])
  return (
    <Card className="px-4 py-1" data-testid="tidy-rows">
      <ul ref={list} aria-label={t('memoryTidy.proposals')} className="divide-y divide-separator">
        {rows.slice(0, most).map((row, index) => (
          <Row key={row.key} {...props} row={row} isOpen={open === row.key} onOpen={(isOpen) => setOpen(isOpen ? row.key : null)} onLeaves={() => { isAt.current = index }} />
        ))}
      </ul>
      {rows.length > most && <div className="border-t border-separator py-2.5"><Button variant="secondary" size="md" onClick={() => setMost(before => before + ROWS_AT_A_TIME)}>{t('memoryTidy.moreRows', { count: rows.length - most })}</Button></div>}
      <p className={cn('py-3 text-label-sm text-secondary', rows.length > 0 && 'border-t border-separator')}>{props.end}</p>
    </Card>
  )
}

function Row({ row, isOpen, onOpen, onLeaves, about, mayDecide, mayWrite, busy, onAnswer, typed }: FindingsProps & { row: RowOf; isOpen: boolean; onOpen: (isOpen: boolean) => void; onLeaves: () => void }) {
  const { t } = useTranslation()
  const body = useId()
  const { kind, findings } = row
  const finding = findings[0]!
  const [writes, setWrites] = useState(() => typed.get(finding.id) !== undefined)
  const change = useRef<HTMLButtonElement>(null)
  const isBusy = findings.some(({ id }) => id === busy)
  const answer = async (one: Finding, what: TidyAnswer, text?: string) => {
    onLeaves()
    return await onAnswer(one, what, text)
  }
  const write = () => { setWrites(true); onOpen(true) }
  const says: ReactNode = kind === 'unused' ? t('memoryTidy.notes', { count: findings.length })
    : kind === 'twice' ? t('memoryTidy.why.twice', { count: finding.notes.length, text: shortened(finding.notes.at(-1)!.text) })
    : finding.evidence ? <Evidence evidence={finding.evidence} /> : shortened(finding.notes[0]!.text)
  const main = !mayDecide || (isOpen && kind !== 'order') ? null
    : kind === 'twice' ? mayWrite && <Button variant="secondary" size="md" aria-disabled={isBusy} onClick={write}>{t('memoryTidy.join')}</Button>
    : kind === 'gone' || kind === 'over' ? <Button variant="secondary" size="md" aria-disabled={isBusy} onClick={() => void answer(finding, 'delete')}>{t('memoryTidy.delete')}</Button>
    : kind === 'dead_line' ? <Button variant="secondary" size="md" aria-disabled={isBusy} onClick={() => void answer(finding, 'correct')}>{t('memoryTidy.removeLine')}</Button>
    : kind === 'unused' ? <Button variant="secondary" size="md" onClick={() => onOpen(true)}>{t('memoryTidy.look')}</Button>
    : null
  return (
    <li className="py-3" data-tidy-kind={kind}>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button" data-tidy-head="" aria-expanded={isOpen} aria-controls={body}
          className="-mx-1.5 flex min-h-control min-w-0 flex-1 items-start gap-1.5 rounded-md px-1.5 py-0.5 text-start hover:bg-fill-hover"
          onClick={() => { if (isOpen) setWrites(false); onOpen(!isOpen) }}
        >
          <ChevronDown className={cn('mt-0.5 size-3.5 shrink-0 text-tertiary motion-safe:transition-transform', !isOpen && '-rotate-90')} aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-label font-semibold text-foreground">{t(TITLES[kind])}</span>
            <span className="block text-label-sm text-secondary wrap-anywhere" dir="auto">{says}</span>
          </span>
        </button>
        {kind === 'order' && <Info_Badge color="destructive">{t('memoryTidy.notFollowed')}</Info_Badge>}
        {main && <div className="shrink-0">{main}</div>}
      </div>
      <div id={body} hidden={!isOpen} className="space-y-3 pt-3">
        {isOpen && (kind === 'unused' ? (
          <ul className="space-y-3">
            {findings.map(one => (
              <li key={one.id} className="space-y-2">
                <NoteCard note={one.notes[0]!} about={about} />
                {mayDecide && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="md" aria-disabled={busy === one.id} onClick={() => void answer(one, 'delete')}>{t('memoryTidy.delete')}</Button>
                    <Button variant="secondary" size="md" aria-disabled={busy === one.id} onClick={() => void answer(one, 'keep')}>{t('memoryTidy.keep')}</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <>
            <div className="space-y-2">{finding.notes.map(note => <NoteCard key={note.id} note={note} about={about} />)}</div>
            {kind === 'order' && <p className="text-label-sm text-secondary">{t('memoryTidy.orderText')}</p>}
            {mayDecide && (writes ? (
              <Words
                id={finding.id} from={kind === 'twice' ? finding.text ?? finding.notes.at(-1)!.text : finding.notes[0]!.text} typed={typed} isBusy={isBusy}
                label={t(kind === 'twice' ? 'memoryTidy.oneNote' : 'memoryTidy.rightNote')} save={t(kind === 'twice' ? 'memoryTidy.join' : 'common.save')}
                onSave={(text) => void answer(finding, kind === 'twice' ? 'join' : 'correct', text)}
                onClose={() => { setWrites(false); requestAnimationFrame(() => change.current?.focus()) }}
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                {kind === 'twice' ? mayWrite && <Button ref={change} size="md" aria-disabled={isBusy} onClick={() => setWrites(true)}>{t('memoryTidy.join')}</Button>
                  : kind === 'dead_line' ? <Button size="md" aria-disabled={isBusy} onClick={() => void answer(finding, 'correct')}>{t('memoryTidy.removeLine')}</Button>
                  : <Button variant={kind === 'order' ? 'secondary' : 'primary'} size="md" aria-disabled={isBusy} onClick={() => void answer(finding, 'delete')}>{t('memoryTidy.delete')}</Button>}
                {(kind === 'gone' || kind === 'over') && mayWrite && <Button ref={change} variant="secondary" size="md" aria-disabled={isBusy} onClick={() => setWrites(true)}>{t('memoryTidy.change')}</Button>}
                {(kind !== 'order' || mayWrite) && <Button variant="secondary" size="md" aria-disabled={isBusy} onClick={() => void answer(finding, 'keep')}>{t(kind === 'order' ? 'memoryTidy.follow' : kind === 'twice' ? 'memoryTidy.keepAll' : 'memoryTidy.keep')}</Button>}
              </div>
            ))}
          </>
        ))}
      </div>
    </li>
  )
}

const shortened = (text: string): string => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 90 ? `${line.slice(0, 88).trimEnd()}…` : line }
