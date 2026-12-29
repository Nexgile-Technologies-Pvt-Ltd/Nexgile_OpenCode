/**
 * "This still waits for something": asked before a person sets an item to Done while an item or a request it waits for
 * is open, or a line of its Done when was not checked, or failed (`done-waits.ts`). It warns: the person may go on. Cancel leaves the
 * status as it was.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { ConfirmDone, OpenWaits } from './done-waits'
import type { OpenLine } from './line-tests'
import { statusLabel } from './statuses'

/** The most lines the dialog shows; the rest is a number. */
const SHOWN = 10
/** The letters that it shows of a line of Done when. */
const LINE_CHARS = 140
const LINE_WORDS: Readonly<Record<OpenLine['why'], string>> = { none: 'specs.workItems.doneWaits.lineNone', failed: 'specs.workItems.doneWaits.lineFailed', wrong: 'specs.workItems.doneWaits.lineWrong' }
const cut = (text: string) => ([...text].length > LINE_CHARS ? `${[...text].slice(0, LINE_CHARS - 1).join('').trimEnd()}…` : text)

/** What the dialog says (unit tests render it with `react-dom/server`). */
export function DoneWaitsList({ waits }: { waits: readonly OpenWaits[] }) {
  const { t } = useTranslation()
  const one = waits.length === 1
  const lines = waits.flatMap((w) => [
    ...w.items.map((i) => ({ id: `${w.key}:${i.key}`, by: w.key, words: t('specs.workItems.doneWaits.item', { key: i.key, status: statusLabel(t, i) }) })),
    ...(w.requests > 0 ? [{ id: `${w.key}:requests`, by: w.key, words: t('specs.workItems.doneWaits.requests', { count: w.requests }) }] : []),
  ].map((line) => ({ ...line, words: one ? line.words : t('specs.workItems.doneWaits.line', { key: line.by, what: line.words }) })).concat(
    (w.lines ?? []).map((line, n) => {
      const words = t(LINE_WORDS[line.why], { line: cut(line.text) })
      return { id: `${w.key}:line:${n}`, by: w.key, words: one ? words : t('specs.workItems.doneWaits.ofItem', { key: w.key, what: words }) }
    }),
  ))
  return (
    <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm wrap-anywhere" data-done-waits="">
      {lines.slice(0, SHOWN).map((l) => <li key={l.id}>{l.words}</li>)}
      {lines.length > SHOWN && <li>{t('specs.workItems.doneWaits.more', { count: lines.length - SHOWN })}</li>}
    </ul>
  )
}

/** `confirm` opens the dialog and resolves with the answer (false when the page closes); `dialog` goes into the page. */
export function useConfirmDone(): { confirm: ConfirmDone; dialog: ReactNode } {
  const { t } = useTranslation()
  // one after another: a second card can be dropped while the first one's dependencies are read
  const [asked, setAsked] = useState<ReadonlyArray<{ id: number; waits: readonly OpenWaits[] }>>([])
  const answers = useRef(new Map<number, (yes: boolean) => void>())
  const next = useRef(0)
  const confirm = useCallback<ConfirmDone>(
    (waits) =>
      new Promise((resolve) => {
        const id = next.current++
        answers.current.set(id, resolve)
        setAsked((all) => [...all, { id, waits }])
      }),
    [],
  )
  useEffect(() => {
    const open = answers.current
    return () => {
      for (const answer of open.values()) answer(false)
      open.clear()
    }
  }, [])
  const now = asked[0]
  const answer = (yes: boolean) => {
    if (!now) return
    answers.current.get(now.id)?.(yes)
    answers.current.delete(now.id)
    setAsked((all) => all.filter((a) => a.id !== now.id))
  }
  // Something that waits is the stronger word; without it only the lines are open
  const isWaiting = now?.waits.some((w) => w.items.length > 0 || w.requests > 0)
  const titleOf = (waits: readonly OpenWaits[]) =>
    waits.length === 1
      ? t(isWaiting ? 'specs.workItems.doneWaits.title' : 'specs.workItems.doneWaits.linesTitle', { key: waits[0]!.key })
      : t(isWaiting ? 'specs.workItems.doneWaits.titleMany' : 'specs.workItems.doneWaits.linesTitleMany', { count: waits.length })
  const dialog = now ? (
    <ConfirmDialog
      // the page's own parts can have a number as their key: two of the same, and the closed dialog stays on the page
      key={`done-waits-${now.id}`}
      name="done-waits"
      title={titleOf(now.waits)}
      description={t('specs.workItems.doneWaits.body')}
      confirmLabel={t('specs.workItems.doneWaits.confirm')}
      busyLabel={t('specs.workItems.doneWaits.confirm')}
      onConfirm={async () => answer(true)}
      onClose={() => answer(false)}
    >
      <DoneWaitsList waits={now.waits} />
    </ConfirmDialog>
  ) : null
  return { confirm, dialog }
}
