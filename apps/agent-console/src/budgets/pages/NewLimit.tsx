/** The box beside the list in which an administrator makes a limit. What is in it stays while somebody looks at another page. */
import { useEffect, useId, useRef } from 'react'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type BudgetDraft, closes, EMPTY_DRAFT, newName, valueOf } from '../form.ts'
import { limitIn } from '../words.ts'
import { type BudgetSettings, settingOf } from './BudgetDialogs.tsx'
import { DraftFields, RulesOfLimit, useDraft } from './DraftFields.tsx'

/** What nobody has kept yet, by its area. */
const kept = new Map<string, BudgetDraft>()

interface NewLimitProps extends Omit<BudgetSettings, 'area'> {
  area: AreaOfMe
  isTwo: boolean
  /** Null: there is no limit yet, so the box stays. */
  close: (() => void) | null
  /** `id`: null when it waits for another administrator. */
  onKept(id: string | null): void
}

export function NewLimit({ area, me, settings, proposals, at, refresh, isTwo, close, onKept }: NewLimitProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const form = useDraft(() => kept.get(area.id) ?? EMPTY_DRAFT)
  const sent = useRef('')
  const state = useRef<Answer<'settings.set'>['state']>('changed')
  // whoever opens it with the button goes on in it. Whoever comes by a link begins at the top of the page
  useEffect(() => {
    if (close !== null && address.hasMoved) heading.current?.focus()
  }, [])
  const change = (draft: BudgetDraft): void => {
    kept.set(area.id, draft)
    form.setDraft(draft)
    form.forget()
  }
  const isMine = (one: { by: { id: string }; reason: string }, reason: string): boolean => one.by.id === me && one.reason === reason
  const read = valueOf(form.draft)
  return (
    <section aria-labelledby={id} data-tour-at="new-limit" className="min-w-0 rounded-lg border bg-paper p-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <h2 id={id} ref={heading} tabIndex={-1} className="min-w-0 flex-1 text-label-lg font-semibold">
          {t('budgets.new')}
        </h2>
        {close && <Button onClick={close}>{t('alerts.close')}</Button>}
      </div>
      <div ref={form.box} className="space-y-4">
        <DraftFields area={area} draft={form.draft} problems={form.problems} isNew change={change} />
        <ReasonDialog
          label={t('budgets.keep')}
          look="main"
          title={t('budgets.keep.title')}
          confirm={t('budgets.keep.now')}
          reasonLabel={t('changes.reason')}
          mayOpen={form.isReady}
          send={async (reason) => {
            const value = form.value()
            // a name that a limit had once has a history, which this one does not go on with
            sent.current = newName(value, new Set(settings.map(({ name }) => name.replace(/^budgets\./, ''))))
            state.current = (await client('settings.set', { params: { area: area.id, name: settingOf(sent.current) }, body: { value, replaces: null, reason } })).state
          }}
          failed={(failure) => (failure.error?.reason === 'behind' ? <Notice kind="bad">{t('budgets.new.taken')}</Notice> : <Refused failure={failure} />)}
          refresh={refresh}
          at={at}
          hasArrived={({ reason }: Failure) => {
            const name = settingOf(sent.current)
            const waits = proposals.some((one) => one.name === name && isMine(one, reason))
            if (waits) state.current = 'waits'
            return waits || settings.some((one) => one.name === name && one.change !== null && isMine(one.change, reason))
          }}
          said={() => ''}
          goesAway
          onDone={() => {
            kept.delete(area.id)
            form.setDraft(EMPTY_DRAFT)
            refresh()
            onKept(state.current === 'waits' ? null : sent.current)
          }}
        >
          {/* once it is kept, the fields are empty, and the dialog goes away a moment later */}
          {'value' in read && <p className="text-label wrap-anywhere">{closes(form.draft) ? t('budgets.form.closes') : t('budgets.keep.what', { limit: limitIn(texts, form.draft, String(read.value.money ?? read.value.tokens ?? read.value.runs)), end: t(`budgets.end.${read.value.atEnd}`) })}</p>}
          <RulesOfLimit isTwo={isTwo} />
        </ReasonDialog>
      </div>
    </section>
  )
}
