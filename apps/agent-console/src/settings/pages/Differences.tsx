/** What a change makes different, field by field. */
import { useId } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { type Difference, listChanges, readableValue, shortValue } from '../words.ts'

const MOST_IN_A_LIST = 30
/** With its words, which most pages that show a setting have no use for. */
const ADDRESS = { path: 'event-addresses/value', load: async () => (await withLateTexts(import('../../event-addresses/pages/AddressValue.tsx'), 'addresses', 'chosen', 'starts', 'starts.form')).AddressValue }
const SCHEDULE = { path: 'schedules/value', load: async () => (await withLateTexts(import('../../schedules/pages/ScheduleValue.tsx'), 'chosen', 'schedules', 'starts.form')).ScheduleValue }

/** `name`: of the setting, so that all of its value stands there in words where nothing was before. `isCut`: the Runtime left some out. `isAhead`: nothing is behind it yet, so it says what would be. */
export function Differences({ name, differences, isCut, isAhead = false }: { name: string; differences: readonly Difference[]; isCut: boolean; isAhead?: boolean }) {
  const { t } = useTexts()
  const id = useId()
  if (differences.length === 0) return <p className="text-label text-secondary">{t('changes.differences.none')}</p>
  return (
    <>
      <ul className="space-y-2">
        {differences.map((one, at) => (
          <li key={one.path.join('\n')} className="min-w-0 rounded-md border border-subtle px-3 py-2 text-label">
            {one.path.length > 0 && <p id={`${id}-${at}`} className="font-mono text-mono-ui wrap-anywhere text-secondary">{one.path.map(visible).join(' › ')}</p>}
            <Sides name={one.path.length === 0 ? name : ''} difference={one} isAhead={isAhead} of={one.path.length === 0 ? null : `${id}-${at}`} />
          </li>
        ))}
      </ul>
      {isCut && <p className="mt-2 text-label text-secondary">{t('changes.differences.more')}</p>}
    </>
  )
}

/** `of`: the id of the place that it is about. Null: it is the whole setting. */
function Sides({ name, difference, isAhead, of }: { name: string; difference: Difference; isAhead: boolean; of: string | null }) {
  const { t } = useTexts()
  const id = useId()
  const list = listChanges(difference)
  const sides = list
    ? ([['changes.differences.removed', list.removed], ['changes.differences.added', list.added]] as const).filter(([, values]) => values.length > 0)
    : ([[isAhead ? 'changes.differences.now' : 'changes.differences.before', difference.before], [isAhead ? 'changes.differences.then' : 'changes.differences.after', difference.after]] as const)
  return (
    <dl className="grid gap-x-3 sm:grid-cols-[max-content_minmax(0,1fr)]">
      {sides.map(([side, value]) => (
        <div key={side} className="contents">
          <dt id={`${id}-${side}`} className="text-secondary">
            {t(side)}
          </dt>
          <dd className="min-w-0 wrap-anywhere">{list ? <Several values={value as readonly string[]} /> : <Value name={name} value={value} of={[of, `${id}-${side}`].filter(Boolean).join(' ')} />}</dd>
        </div>
      ))}
    </dl>
  )
}

function Several({ values }: { values: readonly string[] }) {
  const { t } = useTexts()
  return (
    <>
      <bdi>{values.slice(0, MOST_IN_A_LIST).map((one) => visible(one)).join(', ')}</bdi>
      {values.length > MOST_IN_A_LIST && ` ${t('changes.differences.others', { count: values.length - MOST_IN_A_LIST })}`}
    </>
  )
}

/** A value of a setting. What does not fit into one line can be opened. `of`: the ids of what says which value it is, where a page shows several. */
export function Value({ value, name = '', of }: { value: unknown; name?: string; of?: string }) {
  const texts = useTexts()
  const short = shortValue(texts, name, value)
  const isWhole = short !== null && (typeof value !== 'object' || value === null || (Array.isArray(value) && value.length <= 5))
  return (
    <>
      {short !== null && <bdi className="wrap-anywhere">{short}</bdi>}
      {short === null && name.startsWith('schedules.') && <OpenPage page={SCHEDULE} value={value} />}
      {short === null && name.startsWith('eventAddresses.') && <OpenPage page={ADDRESS} value={value} />}
      {!isWhole && (
        <details>
          <summary aria-describedby={of} className="cursor-pointer py-1 text-label underline underline-offset-2 pointer-coarse:py-3">{texts.t('changes.value.show')}</summary>
          <pre tabIndex={0} aria-label={texts.t('changes.value.label')} role="region" className="mt-1 max-h-96 overflow-auto rounded-md border border-subtle bg-fill-hover p-2 font-mono text-mono-ui">
            {readableValue(value).split('\n').map(visible).join('\n')}
          </pre>
        </details>
      )}
    </>
  )
}
