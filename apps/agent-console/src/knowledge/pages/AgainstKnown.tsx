/** How often the right part comes first when the age of a document does not count, and with what somebody tries (KNW-9): the known questions of all bases that are searched as one. */
import { useId } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type Age, agesToMeasure, type AgesOfGroup, ageText, isSameAge } from '../age.ts'
import { shareText } from '../testing.ts'
import { inQuery, type MeasurementAsOne } from '../together.ts'
import { useAct } from './act.tsx'
import type { OfGroup } from './TestAsOne.tsx'

interface AgainstKnownProps extends Pick<OfGroup, 'area' | 'group'> {
  bases: AgesOfGroup
  /** What somebody tries for all bases. Undefined: each counts it as its settings say. */
  age: Age | null | undefined
}

/** Undefined: nobody has measured it. */
function firstWith({ ages, numbers }: MeasurementAsOne, age: Age | null | undefined, bases: AgesOfGroup): number | undefined {
  const at = age === undefined ? -1 : ages.findIndex((one) => isSameAge(one, age))
  if (at !== -1) return numbers.byAge[at]!.firstPart
  // each base as its settings say, and that is so in all of them
  return age === undefined || bases.every((base) => isSameAge(base.age, age)) ? numbers.firstPart : undefined
}

export function AgainstKnown({ area, group, bases, age }: AgainstKnownProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const known = useAnswer('knowledge_groups.measured', { params: { area: area.id }, query: inQuery(group) })
  const act = useAct(known)
  const { data } = known
  if (!data?.may || data.questions === 0) return null
  const isOpen = data.newest?.state === 'open'
  const shown = isOpen ? data.complete : data.newest
  const ways: Array<{ key: string; name: string; more: string | null; age: Age | null | undefined }> = [
    { key: 'not', name: t('bases.age.measured.not'), more: null, age: null },
    ...(age ? [{ key: 'own', name: t('bases.age.measured.own'), more: ageText(texts, age), age }] : age === undefined && bases.some((base) => base.age !== null) ? [{ key: 'own', name: t('bases.age.measured.each'), more: null, age }] : []),
  ]
  const numbers = ways.map((way) => (shown ? firstWith(shown, way.age, bases) : undefined))
  const isLacking = numbers.includes(undefined)
  const best = Math.max(...numbers.map((one) => one ?? 0))
  const measure = (): Promise<void> => {
    const before = data.newest?.id
    return act.run(() => client('knowledge_groups.measure', { params: { area: area.id }, body: { in: 'label' in group ? group : { bases: [...group.bases] }, ages: agesToMeasure(age, bases) } }), { isDone: (now) => now.newest !== null && now.newest.id !== before, said: t('bases.known.runs') })
  }
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.age.measured', { count: shown?.numbers.asked || data.questions })}
      </h2>
      <div className="space-y-3 text-label">
        {act.trouble}
        <Table label={t('bases.age.measured', { count: shown?.numbers.asked || data.questions })} look="tiny" isInCard columns={[{ id: 'way', name: t('bases.age.measured.way') }, { id: 'first', name: t('bases.known.firstPlace') }]}>
          {ways.map(({ key, name, more }, at) => (
            <Row key={key} data-way={key}>
              <RowName>
                {name}
                {more !== null && <span className="block font-normal text-secondary">{more}</span>}
              </RowName>
              <Cell of="first" className={numbers[at] === best && best > 0 && ways.length > 1 ? 'font-semibold' : ''}>
                {numbers[at] === undefined ? <span className="text-secondary">{t('bases.measured.notYet')}</span> : shareText(texts, numbers[at], shown!.numbers.asked)}
              </Cell>
            </Row>
          ))}
        </Table>
        {isLacking && !isOpen && (
          <Button disabled={act.isBusy} onClick={() => void measure()}>
            {t('bases.age.measure', { count: ways.length })}
          </Button>
        )}
      </div>
    </section>
  )
}
