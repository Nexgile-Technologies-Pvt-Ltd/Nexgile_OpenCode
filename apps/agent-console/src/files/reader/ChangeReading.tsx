/** Another reader, level or limit for the pages of an area: the setting `pageReading`. Where pages go to another place, a second administrator agrees. It comes only to whoever may change it. */
import { useRef, useState } from 'react'
import { useSettings } from '../../settings/pages/state.ts'
import { Rules, type SettingButtonProps, useSending } from '../../settings/pages/SettingButtons.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { dollarsIn } from '../../ui/dollars.ts'
import { MayCome } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { LEVELS } from '../LevelPanel.tsx'
import { MOST_AT_ONCE, MOST_PAGES, type ReadingDraft, readingDraft, type ReadingField, readingValue, wrongIn } from './draft.ts'
import type { PageReading } from './known.ts'
import { goesIn, readerName } from './words.ts'

const NAME = 'pageReading'
const WRONG = '[aria-invalid="true"]:is(input, select)'

interface ChangeProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<PageReading>
  now: PageReading
  toCard(): HTMLElement | null
}

export function ChangeReading({ area, me, known, now, toCard }: ChangeProps) {
  const { t } = useTexts()
  const { known: list, settings, shared } = useSettings(area, me, () => void known.refresh())
  const setting = settings.find(({ name }) => name === NAME)
  if (!list.data) return <MayCome known={list} />
  if (!setting || setting.may === 'unknown') return null
  if (setting.may === 'locked') return <p className="text-label text-secondary">{t('reads.locked')}</p>
  return <Change {...shared} setting={setting} now={now} toCard={toCard} />
}

function Change({ now, toCard, ...props }: SettingButtonProps & Pick<ChangeProps, 'now' | 'toCard'>) {
  const { area, setting, at, refresh } = props
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const sending = useSending(props)
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [draft, setDraft] = useState<ReadingDraft>(() => readingDraft(now.setting, language))
  const [wrong, setWrong] = useState<ReturnType<typeof wrongIn>>(new Map())
  const choice = now.choices.find(({ by }) => by === draft.by)
  const isPaid = draft.by !== 'here'
  const set = (next: Partial<ReadingDraft>, healed?: ReadingField): void => {
    setDraft({ ...draft, ...next })
    setWrong(new Map([...wrong].filter(([field]) => field !== healed)))
  }
  const say = (field: ReadingField): string | null => {
    const key = wrong.get(field)
    return key ? t(key, { most: field === 'atOnce' ? MOST_AT_ONCE : MOST_PAGES }) : null
  }
  const text = (field: Exclude<ReadingField, 'by'>, hint: string, inputMode: 'decimal' | 'numeric') => (
    <Field field={field} label={t(`reads.field.${field}`)} hint={hint} error={say(field)}>
      {(shared) => <input {...shared} inputMode={inputMode} autoComplete="off" maxLength={20} value={draft[field]} onChange={(event) => set({ [field]: event.target.value }, field)} />}
    </Field>
  )
  return (
    <ReasonDialog
      label={t('reads.change')}
      title={t('reads.change.title')}
      confirm={t('changes.change.now')}
      confirmLook="main"
      offBecause={sending.offBecause}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody wrote before stays, as long as it is about the same value
        if (sending.isNew) setDraft(readingDraft(now.setting, language))
        setWrong(new Map())
        sending.open()
      }}
      isReady={() => {
        const found = wrongIn(draft, choice)
        setWrong(found)
        if (found.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
        return found.size === 0
      }}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area, name: setting.name }, body: { value: readingValue(draft, now.setting), replaces, reason, ...sending.knows } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
      goesAway={toCard}
    >
      <div ref={box} className="space-y-4">
        <Rules setting={setting} />
        <div className="space-y-2 text-label">
          <p aria-hidden className="font-medium">
            {t('reads.level')}
          </p>
          <Segments label={t('reads.level')} field="level" options={LEVELS.map((id) => ({ id, name: t(`pieces.level.${id}`) }))} chosen={draft.level} onChoose={(level) => set({ level }, 'by')} />
          <p className="text-secondary">{t(`reads.level.${draft.level}`)}</p>
        </div>
        <Field field="by" label={t('reads.by')} hint={t('reads.by.hint')} error={say('by')}>
          {(shared) => (
            <select {...shared} value={draft.by} onChange={(event) => set({ by: event.target.value }, 'by')}>
              {choice === undefined && <option value={draft.by}>{draft.by}</option>}
              {now.choices.filter(({ by, why }) => why !== 'not_seeing' || by === draft.by).map(({ by, reader, why }) => (
                <option key={by} value={by}>
                  {why === null ? readerName(texts, reader) : t('reads.by.not', { name: readerName(texts, reader) })}
                </option>
              ))}
            </select>
          )}
        </Field>
        {choice && (
          <p className="text-label">
            {choice.why === null ? goesIn(texts, choice.reader) : t(`pieces.noReader.${choice.why}`)} {choice.usdOfPage !== null && t('reads.page.price', { cost: dollarsIn(language, choice.usdOfPage) })}
          </p>
        )}
        {isPaid && <Tick field="isAll" label={t('reads.sends.tick')} hint={t(`reads.sends.${draft.isAll ? 'all' : 'checked'}`)} error={null} isOn={draft.isAll} set={(isAll) => set({ isAll })} />}
        {isPaid && (
          <div className="grid gap-4 sm:grid-cols-2">
            {text('moneyOfDay', t('reads.field.money.hint'), 'decimal')}
            {text('moneyOfFile', t('reads.field.money.hint'), 'decimal')}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {text('pagesOfFile', t('reads.field.pagesOfFile.hint', { most: MOST_PAGES }), 'numeric')}
          {isPaid && text('atOnce', t('reads.field.atOnce.hint', { most: MOST_AT_ONCE }), 'numeric')}
        </div>
      </div>
    </ReasonDialog>
  )
}
