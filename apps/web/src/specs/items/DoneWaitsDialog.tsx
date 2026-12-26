/**
 * "This still waits for something": asked before a person sets an item to Done while an item or a request it waits for
 * is open (`done-waits.ts`). Cancel leaves the status as it was.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { ConfirmDone, OpenWaits } from './done-waits'
import { statusLabel } from './statuses'

/** The most lines the dialog shows; the rest is a number. */
const SHOWN = 10

/** What the dialog says (unit tests render it with `react-dom/server`). */
export function DoneWaitsList({ waits }: { waits: readonly OpenWaits[] }) {
  const { t } = useTranslation()
  const one = waits.length === 1
  const lines = waits.flatMap((w) => [
    ...w.items.map((i) => ({ id: `${w.key}:${i.key}`, by: w.key, words: t('specs.workItems.doneWaits.item', { key: i.key, status: statusLabel(t, i) }) })),
    ...(w.requests > 0 ? [{ id: `${w.key}:requests`, by: w.key, words: t('specs.workItems.doneWaits.requests', { count: w.requests }) }] : []),
  ])
  return (
    <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm" data-done-waits="">
      {lines.slice(0, SHOWN).map((l) => <li key={l.id}>{one ? l.words : t('specs.workItems.doneWaits.line', { key: l.by, what: l.words })}</li>)}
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
  const dialog = now ? (
    <ConfirmDialog
      // the page's own parts can have a number as their key: two of the same, and the closed dialog stays on the page
      key={`done-waits-${now.id}`}
      name="done-waits"
      title={now.waits.length === 1 ? t('specs.workItems.doneWaits.title', { key: now.waits[0]!.key }) : t('specs.workItems.doneWaits.titleMany', { count: now.waits.length })}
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
