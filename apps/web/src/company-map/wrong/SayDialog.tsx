/** What is wrong with an answer, and the right number for whoever knows it (DRF-5). The number that was understood stands below the field, as at a question with a known answer. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type AnswerCard } from '@nexgile/shared/databases/answer'
import { cycleName } from '@nexgile/shared/databases/answer-words'
import { MAP_WRONG_LIMITS as L, type MapRightNumber, type MapWrongAbout, type MapWrongSaid } from '@nexgile/platform-client'
import { numberKeys } from '@nexgile/ui/number-keys'
import { FIELD, FOCUS, LABEL } from '../../cloud/looks'
import { useStep } from '../../cloud/use-step'
import { activeLanguage } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { numberWords, readNumber, typedWords } from '../quality/known'
import type { SaidStore } from './said'
import { wrongProblem } from './words'

export type SaidOf = Pick<AnswerCard, 'question' | 'value' | 'points'>
/** The names of the rows that a number can belong to. Null: nobody can say which number of the answer is meant, as with two columns. Empty: it is one number. */
export function rowsOf({ points }: Pick<SaidOf, 'points'>): string[] | null {
  if (!points) return []
  if (points.series.length !== 1) return null
  return [...new Set(points.labels.filter((label) => label.trim() !== '' && label.trim().length <= L.rowChars))]
}

/** `note`: whoever knows a rule of the source can write it down instead, and it counts at once. */
export default function SayDialog({ store, about, card, before, note, onClose }: { store: SaidStore; about: MapWrongAbout; card: SaidOf; before: MapWrongSaid | null; note: { source: string; onNote(): void } | null; onClose(): void }) {
  const { t } = useTranslation()
  const place = useId()
  const rows = rowsOf(card)
  const nameOf = (label: string): string => (card.points?.of ? cycleName(label, card.points.of, activeLanguage()) : label)
  const needsRow = rows !== null && rows.length > 0 && card.value === null
  const [said, setSaid] = useState(before?.said ?? '')
  const [number, setNumber] = useState(before?.right ? typedWords(before.right.is) : '')
  const [row, setRow] = useState(before?.right?.row ?? (rows?.length === 1 ? rows[0]! : ''))
  /** What is missing is said after the first try, and not while somebody writes. */
  const [isTried, setTried] = useState(false)
  const id = useRef(crypto.randomUUID())
  const { busy, error, run } = useStep()
  const is = readNumber(number)
  const isNumberWrong = number.trim() !== '' && is === null
  const right: MapRightNumber | null = is === null ? null : { is, row: row === '' ? null : row }
  const isRowMissing = right !== null && needsRow && row === ''
  const isEmpty = said.trim() === '' && number.trim() === ''
  const send = () => {
    setTried(true)
    if (isEmpty || isNumberWrong || isRowMissing) return
    run(async () => {
      await store.say({ id: id.current, about, said: said.trim() || null, right, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      onClose()
    })
  }
  return (
    <SettingsDialog
      name="map-wrong" wide scrollBody title={t('companyMap.wrong.dialog.title')} busy={busy} onClose={onClose} onSubmit={send}
      description={<><p dir="auto" className="font-medium wrap-anywhere" data-wrong-question="">{card.question}</p><p>{t('companyMap.wrong.dialog.about')}</p></>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-send-wrong="">{t(busy ? 'companyMap.wrong.dialog.sending' : 'companyMap.wrong.dialog.send')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <span className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${place}-said`} className={LABEL}>{t('companyMap.wrong.dialog.said')}</label>
          <textarea
            id={`${place}-said`} rows={3} dir="auto" value={said} maxLength={L.saidChars} aria-describedby={isTried && isEmpty ? `${place}-hint ${place}-missing` : `${place}-hint`} aria-invalid={isTried && isEmpty ? true : undefined} className={`${FIELD} resize-y py-2`}
            onChange={({ target }) => setSaid(target.value)} data-wrong-words=""
          />
          <span id={`${place}-hint`} className="text-label-sm text-secondary">{t('companyMap.wrong.dialog.saidHint')}</span>
          {isTried && isEmpty && <span id={`${place}-missing`} role="alert" className="text-label-sm text-destructive">{t('companyMap.wrong.dialog.noWords')}</span>}
        </span>
        {rows !== null && (
          <div className={`grid min-w-0 items-start gap-4 ${rows.length > 1 ? 'sm:grid-cols-2' : ''}`}>
            {rows.length > 1 && (
              <span className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${place}-row`} className={LABEL}>{t('companyMap.wrong.dialog.row')}</label>
                <select id={`${place}-row`} value={row} aria-invalid={isTried && isRowMissing ? true : undefined} aria-describedby={isTried && isRowMissing ? `${place}-row-missing` : undefined} className={`${FIELD} h-9 max-sm:h-11`} onChange={({ target }) => setRow(target.value)} data-wrong-row="">
                  <option value="">{t(needsRow ? 'companyMap.wrong.dialog.chooseRow' : 'companyMap.wrong.dialog.whole')}</option>
                  {/* said of an answer that has other rows now */}
                  {row !== '' && !rows.includes(row) && <option value={row}>{nameOf(row)}</option>}
                  {rows.map((one) => <option key={one} value={one}>{nameOf(one)}</option>)}
                </select>
                {isTried && isRowMissing && <span id={`${place}-row-missing`} role="alert" className="text-label-sm text-destructive">{t('companyMap.wrong.dialog.noRow')}</span>}
              </span>
            )}
            <span className="flex min-w-0 flex-col gap-1.5">
              <TextField
                id={`${place}-number`} className="max-sm:h-11" label={t('companyMap.wrong.dialog.right')} hint={t('companyMap.quality.dialog.numberHint')} value={number} maxLength={60} {...numberKeys()} autoComplete="off" dir="ltr" required={false}
                error={isTried && isNumberWrong ? t('companyMap.quality.dialog.noNumber') : null} onChange={({ target }) => setNumber(target.value)} data-wrong-number=""
              />
              {is !== null && <span role="status" className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-understood="">{t('companyMap.quality.dialog.understood')} <bdi>{numberWords(is)}</bdi></span>}
            </span>
          </div>
        )}
        {note && (
          <p className="text-label-sm text-secondary wrap-anywhere">
            {t('companyMap.wrong.dialog.note', { source: note.source })}{' '}
            <button type="button" disabled={busy} className={`rounded-sm font-medium text-accent hover:text-foreground ${FOCUS} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} onClick={note.onNote} data-write-note="">{t('companyMap.wrong.dialog.writeNote')}</button>
          </p>
        )}
        {error !== null && <div data-refused=""><RequestError problem={wrongProblem(error)} /></div>}
      </div>
    </SettingsDialog>
  )
}
