/** `areas/<area>/models/choose`: every model that the connections of an area lead to, to filter, to compare and to choose one (docs/agents/models.md). */
import { useMemo } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import {
  agentKey, type Asked, askedIn, CAN, CATALOGUE, foundIn, kindOf, KINDS, MOST_COMPARED, type Catalogue as Known, type ModelOfCatalogue, NOTHING_ASKED, pickedIn, placeOf, queryOf, readsIn, SORTS, whyNot,
} from '../catalogue.ts'
import { labelsIn } from '../catalogue-words.ts'
import { amountIn } from '../price.ts'
import type { PartOfCatalogue } from './Catalogue.tsx'
import { Marks, ModelName, Prices, Quiet, Reads, TestsOfModel, whereIs } from './CatalogueRows.tsx'
import { NewFacts } from './FactsDialogs.tsx'
import { TakeModel } from './TakeModel.tsx'

const FIRST_MODELS = 50

export function AllModels({ area, known, list, settings }: PartOfCatalogue) {
  const texts = useTexts()
  const { t } = texts
  const { address, voice } = useConsole()
  const query = address.query()
  const said = query.toString()
  const { data } = known
  const [asked, picked, showsOpen] = useMemo(() => [askedIn(query), pickedIn(query), query.get('open') !== null] as const, [said])
  const found = useMemo(() => data && foundIn(data, asked), [data, asked])
  const [soMany, setCount] = useOpened('models', FIRST_MODELS, JSON.stringify(asked))
  const count = useLinesShown(soMany)
  const go = (next: Asked, places: readonly string[], more: { open?: string } = {}, options?: { replace: boolean }): void => address.go(`${areaPath(area.id, 'models', CATALOGUE)}${queryOf(next, places, more)}`, options)
  const open = showsOpen ? { open: 'yes' } : {}
  const agent = data?.agents.find((one) => agentKey(one) === asked.agent) ?? null
  const models = found ? (showsOpen ? [...found.models, ...found.open] : found.models) : []
  const isKnown = (one: { connection: string; model: string }): boolean => data?.models.some((other) => placeOf(other) === placeOf(one)) ?? false
  // what somebody chose stays chosen, also while the list shows others
  const chosen = data ? picked.flatMap((place) => data.models.find((one) => placeOf(one) === place) ?? []) : []
  const pick = (one: ModelOfCatalogue, isOn: boolean): void => {
    const places = isOn ? [...picked, placeOf(one)] : picked.filter((place) => place !== placeOf(one))
    go(asked, places, open, { replace: true })
    voice.say(t('models.choose.picked', { count: places.length, most: MOST_COMPARED }))
  }
  return (
    <Page
      title={t('models.choose.title')}
      known={known}
      above={
        <p className="mb-3">
          <Link to={areaPath(area.id, 'models')} className="text-label underline underline-offset-2">
            {t('models.choose.back')}
          </Link>
        </p>
      }
      actions={data && settings && data.connections.length > 0 && <NewFacts {...settings} model={null} connections={data.connections} isKnown={isKnown} />}
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('models.choose.what')}</p>
      {data && found && (
        <div className="grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-4">
          {data.models.length === 0 ? (
            <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('models.choose.none')}</p>
          ) : (
            <>
              {data.reports === 0 && <Notice title={t('models.choose.noReports.title')}>{<p>{t('models.choose.noReports')}</p>}</Notice>}
              <Filters data={data} asked={asked} found={{ count: models.length, hasMore: models.length > count, nothing: t('models.choose.nothing') }} send={(next) => go(next, picked)} />
              <About agent={agent} asked={asked} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-label font-medium">{t('models.choose.count', { count: models.length })}</p>
                <Picked area={area.id} chosen={chosen} asked={asked} clear={() => go(asked, [], open, { replace: true })} />
              </div>
              {models.length === 0 ? (
                <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('models.choose.nothing')}</p>
              ) : (
                <Table
                  look="many"
                  label={t('models.choose.title')}
                  columns={[
                    { id: 'pick', name: t('models.choose.column.pick'), isUnseen: true, className: 'w-12' }, { id: 'model', name: t('models.column.model'), className: 'w-[30%]' }, { id: 'price', name: t('models.choose.column.price') },
                    { id: 'reads', name: t('models.choose.column.reads') }, { id: 'can', name: t('models.choose.column.can') }, { id: 'tests', name: t('models.choose.column.tests') },
                    { id: 'do', name: t('models.choose.column.do'), isUnseen: true },
                  ]}
                >
                  {models.slice(0, count).map((one) => (
                    <Row key={placeOf(one)} data-model={placeOf(one)}>
                      <Cell>
                        <Pick one={one} isOn={picked.includes(placeOf(one))} isFull={picked.length >= MOST_COMPARED} pick={pick} />
                      </Cell>
                      <RowName>
                        <ModelName area={area.id} one={one} />
                        <Quiet>{whereIs(texts, data, one.connection)}</Quiet>
                        <Marks one={one} />
                      </RowName>
                      <Cell of="price">
                        <Prices one={one} />
                      </Cell>
                      <Cell of="reads">
                        <Reads one={one} />
                      </Cell>
                      <Cell of="can">
                        <WhatItCan one={one} />
                      </Cell>
                      <Cell of="tests">
                        <TestsOfModel one={one} agent={agent} isLong />
                      </Cell>
                      <Cell className="whitespace-nowrap wrap-normal @4xl:text-end">{whyNot(one) === null && <TakeModel area={area} model={one} catalogue={data} list={list} />}</Cell>
                    </Row>
                  ))}
                </Table>
              )}
              {models.length > count && (
                <Button className="justify-self-start" onClick={() => setCount(count + FIRST_MODELS)}>
                  {t('models.choose.more', { count: Math.min(FIRST_MODELS, models.length - count) })}
                </Button>
              )}
              {found.open.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 text-label">
                  <p className="min-w-0">{t('models.choose.open', { count: found.open.length })}</p>
                  <Button aria-expanded={showsOpen} onClick={() => go(asked, picked, showsOpen ? {} : { open: 'yes' }, { replace: true })}>
                    {t(showsOpen ? 'models.choose.open.hide' : 'models.choose.open.show')}
                  </Button>
                </div>
              )}
              <Quiet>
                {t('models.choose.note')} {data.more > 0 && t('models.choose.cut', { count: data.more })}
              </Quiet>
            </>
          )}
        </div>
      )}
    </Page>
  )
}

function Pick({ one, isOn, isFull, pick }: { one: ModelOfCatalogue; isOn: boolean; isFull: boolean; pick(one: ModelOfCatalogue, isOn: boolean): void }) {
  const { t } = useTexts()
  const isOff = isFull && !isOn
  return (
    <label className="flex min-h-6 items-center gap-2 pointer-coarse:min-h-11">
      <input type="checkbox" className="size-4 shrink-0" aria-label={t('models.choose.pick', { model: visible(one.model) })} checked={isOn} disabled={isOff} onChange={(event) => pick(one, event.target.checked)} />
      <span aria-hidden className="@4xl:hidden">
        {t('models.choose.column.pick')}
      </span>
    </label>
  )
}

function WhatItCan({ one }: { one: ModelOfCatalogue }) {
  const { t } = useTexts()
  const [yes, open] = [CAN.filter((can) => one[can]?.yes), CAN.filter((can) => one[can] === null)]
  if (one.writes !== 'writes') return null
  return (
    <ul className="space-y-0.5">
      {yes.map((can) => (
        <li key={can}>{t(`models.choose.filter.${can}`)}</li>
      ))}
      {open.length > 0 && (
        <li className="text-secondary">
          {t('models.choose.notKnown')}: {open.map((can) => t(`models.choose.filter.${can}`)).join(', ')}
        </li>
      )}
    </ul>
  )
}

/** What the person has chosen to stand beside each other, and the way there. */
function Picked({ area, chosen, asked, clear }: { area: string; chosen: readonly ModelOfCatalogue[]; asked: Asked; clear(): void }) {
  const { t } = useTexts()
  if (chosen.length === 0) return null
  return (
    <section aria-label={t('models.choose.compare.title')} className="flex min-w-0 flex-wrap items-center gap-3">
      <p className="min-w-0 text-label wrap-anywhere">
        {t('models.choose.picked', { count: chosen.length, most: MOST_COMPARED })}: {chosen.map(({ model }) => visible(model)).join(', ')}. {chosen.length === 1 && t('models.choose.compare.one')}{chosen.length === MOST_COMPARED && t('models.choose.picked.full', { most: MOST_COMPARED })}
      </p>
      <Button onClick={clear}>{t('models.choose.compare.clear')}</Button>
      {chosen.length > 1 && (
        <LinkButton look="main" to={`${areaPath(area, 'models', CATALOGUE, 'compare')}${queryOf(asked, chosen.map(placeOf))}`}>
          {t('models.choose.compare')}
        </LinkButton>
      )}
    </section>
  )
}

/** What the chosen agent asks for, and what was typed and is no number. */
function About({ agent, asked }: { agent: Known['agents'][number] | null; asked: Asked }) {
  const texts = useTexts()
  const { t } = texts
  const wrong = [Number.isNaN(amountIn(asked.price)) && t('models.choose.form.wrong.price', { text: visible(asked.price) }), Number.isNaN(readsIn(asked.reads)) && t('models.choose.form.wrong.reads', { text: visible(asked.reads) })].filter((one) => one !== false)
  const name = agent && visible(agent.title)
  return (
    <>
      {wrong.length > 0 && (
        <Notice kind="bad">
          {wrong.map((one) => (
            <p key={one} role="alert" className="wrap-anywhere">
              {one}
            </p>
          ))}
        </Notice>
      )}
      {agent && (
        <p className="text-label wrap-anywhere">
          {agent.tools && t('models.choose.agent.tools', { agent: name! })} {agent.labels.length > 0 && t('models.choose.agent.labels', { agent: name!, labels: labelsIn(texts, agent.labels) })} {t('models.choose.agent.tests')}
        </p>
      )}
    </>
  )
}

function Filters({ data, asked, found, send }: { data: Known; asked: Asked; found: { count: number; hasMore: boolean; nothing: string }; send(asked: Asked): void }) {
  const texts = useTexts()
  const { t } = texts
  const kinds = KINDS.filter((kind) => data.models.some((one) => kindOf(one) === kind))
  const isAsked = JSON.stringify(asked) !== JSON.stringify(NOTHING_ASKED)
  const select = 'max-w-full sm:max-w-64'
  return (
    <div className="rounded-lg border bg-paper p-4">
      <ListForm values={asked} from="" found={found} send={t('models.choose.form.now')} onSend={(values) => send({ ...NOTHING_ASKED, ...values })} className="!mb-0">
        <ListField label={t('models.choose.form.search')} className="min-w-0 flex-1 basis-64">
          <input type="search" name="search" defaultValue={asked.search} maxLength={200} autoComplete="off" className={FIELD} />
        </ListField>
        {data.agents.length > 0 && (
          <ListField label={t('models.choose.form.agent')} className={select}>
            <select name="agent" defaultValue={asked.agent} className={FIELD}>
              <option value="">{t('models.choose.form.agent.any')}</option>
              {data.agents.map((one) => (
                <option key={agentKey(one)} value={agentKey(one)}>
                  {t('models.choose.form.agent.of', { agent: visible(one.title), package: visible(one.packageTitle) })}
                </option>
              ))}
            </select>
          </ListField>
        )}
        {data.connections.length > 1 && (
          <ListField label={t('models.choose.form.connection')} className={select}>
            <select name="connection" defaultValue={asked.connection} className={FIELD}>
              <option value="">{t('models.choose.form.connection.any')}</option>
              {data.connections.map(({ name, labels }) => (
                <option key={name} value={name}>
                  {labels.length > 0 ? t('models.choose.form.connection.of', { name: visible(name), labels: labels.map(visible).join(', ') }) : visible(name)}
                </option>
              ))}
            </select>
          </ListField>
        )}
        <ListField label={t('models.choose.form.price')} className="w-full sm:w-56">
          <input name="price" defaultValue={asked.price} inputMode="decimal" maxLength={20} autoComplete="off" placeholder={t('models.choose.form.price.hint')} className={FIELD} />
        </ListField>
        <ListField label={t('models.choose.form.reads')} className="w-full sm:w-52">
          <input name="reads" defaultValue={asked.reads} inputMode="numeric" maxLength={20} autoComplete="off" placeholder={t('models.choose.form.reads.hint')} className={FIELD} />
        </ListField>
        {kinds.length > 0 && (
          <ListField label={t('models.choose.form.kind')}>
            <select name="kind" defaultValue={asked.kind} className={FIELD}>
              <option value="">{t('models.choose.form.kind.writes')}</option>
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`models.choose.form.kind.${kind}`)}
                </option>
              ))}
            </select>
          </ListField>
        )}
        <ListField label={t('models.choose.form.sort')}>
          <select name="sort" defaultValue={asked.sort} className={FIELD}>
            {SORTS.map((one) => (
              <option key={one} value={one === 'usual' ? '' : one}>
                {t(`models.choose.form.sort.${one}`)}
              </option>
            ))}
          </select>
        </ListField>
        <fieldset className="min-w-0 basis-full">
          <legend className="mb-1 text-label text-secondary">{t('models.choose.form.can')}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {CAN.map((one) => (
              <label key={one} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
                <input type="checkbox" name={one} value="yes" defaultChecked={asked[one] !== ''} className="size-4 shrink-0" />
                {t(`models.choose.filter.${one}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {isAsked && <Button onClick={() => send(NOTHING_ASKED)}>{t('models.choose.form.all')}</Button>}
      </ListForm>
    </div>
  )
}
