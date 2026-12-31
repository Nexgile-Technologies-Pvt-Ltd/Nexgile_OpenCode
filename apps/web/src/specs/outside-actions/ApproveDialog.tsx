/**
 * NXT-1: the question before anything is written in another system. It shows every entry whole, one below the other, exactly as it goes: the
 * system, the project or the ticket, the account, the title and the text. The button works once the person said at the end that they read them,
 * so Enter alone approves nothing. What goes with the yes are the entries as they stand here: when somebody changed one meanwhile, none is
 * done, and the question comes again with the words as they are now.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OutsideAction } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { nameOf, warningsOf, wayBackWords, whereWords } from './model'
import { EntryChip, Exactly } from './parts'
import type { OpenList } from './use-outside-list'

const isSame = (a: readonly OutsideAction[], b: readonly OutsideAction[]) => a.length === b.length && a.every((e, i) => e.id === b[i]!.id && e.digest === b[i]!.digest)

export function ApproveDialog({ entries, open, onClose, onDone }: { entries: readonly OutsideAction[]; open: OpenList; onClose(): void; onDone(ids: string[]): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  /** What the person reads. It stays as it is while they read, whatever the list says meanwhile. */
  const [shown, setShown] = useState(entries)
  const [isRead, setRead] = useState(false)
  const top = useRef<HTMLParagraphElement>(null)
  const [isBusy, setBusy] = useState(false)
  // what was approved leaves the list with the answer, a moment before this closes
  const isOther = !isBusy && !isSame(shown, entries)
  const n = { count: shown.length, number: formatNumber(shown.length) }
  const lookAgain = () => {
    open.clear()
    setShown(entries)
    setRead(false)
    focusSoon(() => top.current)
  }
  const approve = async () => {
    if (!isRead || isBusy || isOther) return
    setBusy(true)
    if (await open.approve(shown)) onDone(shown.map((e) => e.id))
    else setBusy(false)
  }
  return (
    <SettingsDialog
      name="outside-approve" wide="lg" scrollBody busy={isBusy} onClose={onClose}
      title={t('specs.outsideActions.approve.title', n)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
          {/* no submit button: Enter in the tick sends nothing */}
          <PrimaryButton disabled={!isRead || isBusy || isOther} onClick={() => void approve()} data-outside-approve="">{t(isBusy ? 'specs.outsideActions.approve.sending' : 'specs.outsideActions.approve.go', n)}</PrimaryButton>
        </>
      }
    >
      <p ref={top} tabIndex={-1} autoFocus className="text-label-sm outline-none" data-outside-approve-top="">{t('specs.outsideActions.approve.about')}</p>
      {shown.length > 0 && (
        <ol className="flex min-w-0 flex-col gap-4" data-outside-approve-list={shown.length}>
          {shown.map((e) => (
            <li key={e.id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-outside-approves={e.id}>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <h3 className="min-w-0 text-label font-semibold wrap-anywhere" dir="auto">{nameOf(e, t)}</h3>
                <EntryChip entry={e} />
              </div>
              <p className="text-label-sm text-secondary wrap-anywhere">
                <bdi>{e.connectionId === null ? t('specs.outsideActions.approve.here', { where: whereWords(e, t) }) : t('specs.outsideActions.approve.where', { system: e.system, where: whereWords(e, t), account: e.account ?? '' })}</bdi>
              </p>
              {warningsOf(e, t, locale).map((words) => <p key={words} className="text-label-sm text-info wrap-anywhere">{words}</p>)}
              <Exactly entry={e} isWhole />
              <p className="text-caption text-secondary">{t('specs.outsideActions.approve.back', { words: wayBackWords(e, t) })}</p>
            </li>
          ))}
        </ol>
      )}
      {isOther ? (
        <div role="alert" className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-outside-approve-other="">
          <p>{t(entries.length === 0 ? 'specs.outsideActions.approve.noneLeft' : 'specs.outsideActions.approve.changed')}</p>
          {entries.length > 0 && <SecondaryButton onClick={lookAgain}>{t('specs.outsideActions.approve.lookAgain')}</SecondaryButton>}
        </div>
      ) : (
        <>
          <label className="flex min-h-9 cursor-pointer items-center gap-2.5 border-t border-border pt-3 text-label-sm font-medium pointer-coarse:min-h-11">
            <input id={`${id}-read`} type="checkbox" className="size-4 shrink-0 accent-accent-solid" checked={isRead} disabled={isBusy} onChange={(event) => setRead(event.target.checked)} data-outside-read="" />
            {t('specs.outsideActions.approve.read', n)}
          </label>
          <SpecsProblemNotice problem={open.problem} />
        </>
      )}
    </SettingsDialog>
  )
}
