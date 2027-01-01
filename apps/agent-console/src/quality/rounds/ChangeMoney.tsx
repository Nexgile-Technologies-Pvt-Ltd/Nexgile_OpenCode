/** Another limit for what all rounds of an area may cost on a day: the setting `qualityRounds` (docs/agents/area-settings.md). It comes only to whoever may change it. */
import { useRef, useState } from 'react'
import { amountProblem } from '../../budgets/form.ts'
import { readAmount, writtenAmount } from '../../budgets/words.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { Rules, type SettingButtonProps, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { MayCome } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'

const NAME = 'qualityRounds'

interface ChangeProps {
  area: AreaOfMe
  me: { id: string }
  /** Asks for the numbers of the page anew. */
  refresh(): Promise<void>
}

export function ChangeMoneyOfRounds({ area, me, refresh }: ChangeProps) {
  const { t } = useTexts()
  const { known, settings, proposals, shared } = useSettings(area, me, () => void refresh())
  const setting = settings.find(({ name }) => name === NAME)
  if (!known.data) return <MayCome known={known} />
  if (!setting || setting.may === 'unknown') return null
  if (setting.may === 'locked') return <p className="mt-2 text-label text-secondary">{t('rounds.money.locked')}</p>
  return (
    <div className="mt-2">
      {proposals.some(({ name }) => name === NAME) && (
        <p id={waitsId(NAME)} className="mb-2 text-label">
          {t('changes.waits')}{' '}
          <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
            {t('quality.toChanges')}
          </Link>
        </p>
      )}
      <ChangeMoney {...shared} setting={setting} />
    </div>
  )
}

function ChangeMoney(props: SettingButtonProps) {
  const { area, setting, at, refresh } = props
  const { t, language } = useTexts()
  const { client } = useConsole()
  const sending = useSending(props)
  const written = (): string => writtenAmount(language, String((setting.value as { money?: unknown } | null)?.money ?? ''))
  const [text, setText] = useState(written)
  const [problem, setProblem] = useState<TextKey | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const read = readAmount('money', text)
  return (
    <ReasonDialog
      label={t('rounds.money.change')}
      title={t('rounds.money.change.title')}
      confirm={t('changes.change.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody wrote before stays, as long as it is about the same value
        if (sending.isNew) setText(written())
        setProblem(null)
        sending.open()
      }}
      isReady={() => {
        setProblem(read.ok ? null : amountProblem('money', read.problem))
        if (!read.ok) field.current?.focus()
        return read.ok
      }}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area, name: setting.name }, body: { value: { money: read.ok ? read.amount : '' }, replaces, reason, ...sending.knows() } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
    >
      <Rules setting={setting} />
      <Field field="money" label={t('rounds.money.field')} hint={t('rounds.money.field.hint')} error={problem && t(problem)}>
        {(shared) => <input {...shared} ref={field} inputMode="decimal" autoComplete="off" maxLength={20} value={text} onChange={(event) => setText(event.target.value)} />}
      </Field>
    </ReasonDialog>
  )
}
