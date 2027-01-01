/** On the page of a start with a choice: the last runs of its workflow, each with the connection that it works with, and only those of one of them. */
import { useId, useState } from 'react'
import { nameOfRun } from '../../runs/name.ts'
import { amountIn } from '../../runs/lengths.ts'
import { addressOf } from '../../runs/filter.ts'
import { StateMark } from '../../runs/pages/StateMark.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { choiceKey, type FormChoices, nameOfChoices } from '../chosen.ts'

const SHOWN = 10

export function RunsOfStart({ area, from, workflow, connections }: { area: string; from: string; workflow: string; connections: readonly FormChoices[] }) {
  const { t, language } = useTexts()
  const id = useId()
  const [choice, setChoice] = useState('')
  const known = useAnswer('runs.rows', { params: { area }, query: { package: from, workflow, limit: SHOWN, ...(choice !== '' && { choice }) } })
  const rows = known.data?.rows ?? []
  const hasCost = rows.some(({ costUsd }) => costUsd !== null)
  const columns = [
    { id: 'run', name: t('choices.runs.run') }, ...connections.map((one) => ({ id: `choice-${one.name}`, name: nameOfChoices(one) })), { id: 'state', name: t('runs.column.state') },
    ...(hasCost ? [{ id: 'cost', name: t('runs.column.cost') }] : []),
  ]
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id={id} className="text-title">{t('choices.runs')}</h2>
        {connections.map((one) => (
          <label key={one.name} className="flex max-w-full flex-wrap items-center gap-2 text-label">
            <span className="wrap-anywhere">{nameOfChoices(one)}</span>
            <select
              className={`${FIELD} w-auto! max-w-full`} value={one.choices.some(({ key }) => choiceKey({ package: from, name: one.name, key }) === choice) ? choice : ''}
              onChange={({ target }) => setChoice(target.value)}
            >
              <option value="">{t('choices.runs.all')}</option>
              {one.choices.map(({ key, title }) => <option key={key} value={choiceKey({ package: from, name: one.name, key })}>{visible(title)}</option>)}
            </select>
          </label>
        ))}
        <Link to={`${areaPath(area, 'runs')}${addressOf({ package: from, workflow, ...(choice !== '' && { choice }) })}`} className="text-label underline underline-offset-2">{t('choices.runs.more')}</Link>
      </div>
      <KnownPart known={known}>
        {rows.length === 0 ? (
          <p className="text-label text-secondary">{t(choice === '' ? 'choices.runs.none' : 'choices.runs.none.of')}</p>
        ) : (
          <Table label={t('choices.runs')} columns={columns} look="few">
            {rows.map(({ id: run, run: known, costUsd, choices, isAgain }) => (
              <Row key={run} data-run={run}>
                <RowName>
                  <Link to={areaPath(area, 'runs', run)} className="font-medium underline underline-offset-2">{visible(nameOfRun(known))}</Link>
                </RowName>
                {connections.map(({ name }) => {
                  const own = choices.find((one) => one.name === name)
                  const words = own && visible(own.title ?? own.key)
                  return <Cell key={name} of={`choice-${name}`}>{words === undefined ? <span className="text-secondary">{t('choices.runs.before')}</span> : isAgain ? t('choices.runs.again', { choice: words }) : words}</Cell>
                })}
                <Cell of="state"><StateMark state={known.state} /></Cell>
                {hasCost && <Cell of="cost">{costUsd === null || Number(costUsd) === 0 ? '–' : amountIn(language, costUsd)}</Cell>}
              </Row>
            ))}
          </Table>
        )}
      </KnownPart>
    </section>
  )
}
