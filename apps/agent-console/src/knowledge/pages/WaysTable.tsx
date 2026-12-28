/** How many of the known questions find their right part with each of the settings, side by side (KBS-5). */
import { type ComponentProps, Fragment } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { useKeptFocus } from '../../ui/use-kept-focus.ts'
import type { Settings, SettingName } from '../searching.ts'
import { inOrder, isSame, type Measured, type Measurement, msText, ownWayText, shareText, triesOf, type Tries, type Way } from '../testing.ts'
import { NAMES, settingText } from './HowSearched.tsx'

/** Words that somebody presses, below what they are about. */
function Pressed({ disabled = false, ...rest }: Pick<ComponentProps<'button'>, 'disabled' | 'onClick' | 'children'>) {
  const button = useKeptFocus<HTMLButtonElement>(disabled)
  return <button ref={button} type="button" disabled={disabled} className="min-h-6 font-medium underline underline-offset-2 disabled:opacity-50 pointer-coarse:min-h-11" {...rest} />
}

interface WaysTableProps {
  measurement: Measurement
  /** What is compared from the next time on, for whoever may say it here. Null: the numbers alone. */
  now: Pick<Measured, 'compared' | 'inUse'> | null
  isBusy?: boolean
  onTry?(tries: Tries): void
  onTakeOut?(key: string): void
}

export function WaysTable({ measurement: { version, ways }, now, isBusy = false, onTry, onTakeOut }: WaysTableProps) {
  const texts = useTexts()
  const { t } = texts
  const { voice } = useConsole()
  return (
    <Table
        label={t('bases.known.title')}
        columns={[{ id: 'way', name: t('bases.tab.how') }, { id: 'among', name: t('bases.known.among') }, { id: 'first', name: t('bases.known.firstPlace') }, { id: 'time', name: t('bases.known.time') }]}
      >
        {inOrder(ways).map(({ way, at }) => {
          const { numbers, tries, settings } = way
          const isOwn = tries === null
          const compared = tries && now?.compared.find((one) => isSame(one.tries, tries))
          const strong = isOwn ? 'font-semibold' : ''
          return (
            <Row key={at} data-way={isOwn ? 'own' : Object.keys(tries).join(' ')}>
              <RowName>
                <span className={strong}>
                  <WayName way={way} />
                </span>{' '}
                {isOwn && now && <Pill tone={version === now.inUse ? 'good' : 'none'}>{t(version === now.inUse ? 'bases.known.inUse' : 'bases.known.wasInUse')}</Pill>}
                {!isOwn && onTry && settings && (
                  <span className="mt-1 flex flex-wrap gap-x-3">
                    <Pressed onClick={() => { onTry(triesOf(tries)); voice.say(t('bases.known.way.tried')) }}>{t('bases.known.way.try')}</Pressed>
                    {compared && onTakeOut && <Pressed disabled={isBusy} onClick={() => onTakeOut(compared.key)}>{t('bases.known.way.takeOut')}</Pressed>}
                  </span>
                )}
              </RowName>
              <Cell of="among" className={strong}>
                <Share count={numbers.among} of={numbers.counted} />
              </Cell>
              <Cell of="first" className={strong}>
                <Share count={numbers.first} of={numbers.counted} />
              </Cell>
              <Cell of="time" className={`whitespace-nowrap ${strong}`}>{msText(texts, numbers.p95)}</Cell>
            </Row>
          )
        })}
    </Table>
  )
}

function Share({ count, of }: { count: number; of: number }) {
  const texts = useTexts()
  return (
    <>
      {shareText(texts, count, of)} <span className="font-normal whitespace-nowrap text-secondary">{of > 0 && texts.t('bases.known.of', { number: count, count: of })}</span>
    </>
  )
}

/** `By words only`, or `Weight of the meaning: 0.7, Sort again with a model: on` for what somebody compares. */
export function WayName({ way: { tries, settings } }: { way: Pick<Way, 'tries' | 'settings'> }) {
  const texts = useTexts()
  const { t } = texts
  if (tries === null) return ownWayText(texts, settings)
  const names = Object.keys(tries) as SettingName[]
  const own = { ...settings, ...tries } as Settings
  return names.map((name, at) => (
    <Fragment key={name}>
      {at > 0 && ', '}
      {name === 'by' ? settingText(texts, name, own) : t('bases.how.value', { name: t(NAMES[name]), value: settingText(texts, name, own) })}
    </Fragment>
  ))
}
