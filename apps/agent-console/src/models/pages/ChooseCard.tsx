/** Beside the roles: the first models of the catalogue with their price, their size and the tests of this area, and the way to all of them. */
import { useMemo, useState } from 'react'
import { areaPath } from '../../state/address.ts'
import { type Shown, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { CAN, type Can, CATALOGUE, type Catalogue, foundIn, NOTHING_ASKED, placeOf, queryOf } from '../catalogue.ts'
import { Marks, ModelName, Prices, Quiet, Reads, TestsOfModel } from './CatalogueRows.tsx'

const FIRST_MODELS = 5

export function ChooseCard({ area, known }: { area: string; known: Shown<Catalogue> }) {
  const { t } = useTexts()
  const [can, setCan] = useState<Can | ''>('')
  const { data } = known
  const asked = { ...NOTHING_ASKED, ...(can !== '' && { [can]: 'yes' }) }
  const found = useMemo(() => (data ? foundIn(data, asked) : null), [data, can])
  // the same model at two providers: its name alone does not tell them apart
  const first = found?.models.slice(0, FIRST_MODELS) ?? []
  const all = `${areaPath(area, 'models', CATALOGUE)}${queryOf(asked)}`
  return (
    <section aria-labelledby="choose-a-model" className="min-w-0 rounded-lg border bg-paper p-4">
      <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id="choose-a-model" className="text-label-lg font-semibold">
          {t('models.choose.title')}
        </h2>
        <div className="w-40 max-w-full">
          <select aria-label={t('models.choose.filter')} value={can} onChange={(event) => setCan(event.target.value as Can | '')} className={FIELD}>
            <option value="">{t('models.choose.filter.any')}</option>
            {CAN.map((one) => (
              <option key={one} value={one}>
                {t(`models.choose.filter.${one}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <KnownPart known={known} isSecond>
        {data && found && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
            {data.models.length === 0 ? (
              <p className="text-label">{t('models.choose.none')}</p>
            ) : found.models.length === 0 ? (
              <p className="text-label">{t('models.choose.nothing.short')}</p>
            ) : (
              <Table
                label={t('models.choose.title')}
                columns={[
                  { id: 'model', name: t('models.column.model'), className: 'min-w-24' }, { id: 'price', name: t('models.choose.column.price') },
                  { id: 'reads', name: t('models.choose.column.reads') }, { id: 'tests', name: t('models.choose.column.tests') },
                ]}
              >
                {first.map((one) => (
                  <Row key={placeOf(one)}>
                    <RowName>
                      <ModelName area={area} one={one} />
                      {first.some((other) => other !== one && other.model === one.model) && <Quiet>{visible(one.connection)}</Quiet>}
                      <Marks one={{ ...one, usedIn: [], before: null }} />
                    </RowName>
                    <Cell of="price" className="wrap-normal">
                      <Prices one={one} />
                    </Cell>
                    <Cell of="reads" className="wrap-normal">
                      <Reads one={one} />
                    </Cell>
                    <Cell of="tests" className="wrap-normal">
                      <TestsOfModel one={one} agent={null} />
                    </Cell>
                  </Row>
                ))}
              </Table>
            )}
            <Quiet>{t('models.choose.note')}</Quiet>
            {data.models.length > 0 && (
              <Link to={all} className="justify-self-start text-label font-medium underline underline-offset-2">
                {t('models.choose.all', { count: data.models.length })}
              </Link>
            )}
          </div>
        )}
      </KnownPart>
    </section>
  )
}
