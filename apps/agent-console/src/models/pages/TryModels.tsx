/** "Try it": one message to these models in the chat of Studio, side by side. Those that have no role in the area for tests get one here, with a reason. */
import { useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ApiError } from '../../api/client.ts'
import { ButtonLink } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { agentKey, type Catalogue, type ModelOfCatalogue, placeOf } from '../catalogue.ts'
import { choiceToTry, type PlaceToTry, type Ready, readyIn, roleToTry, studioPath, type WhereToTry } from '../try.ts'

/** Another person can have used the name for a model that they tried before. */
const MOST_NAMES = 5

export function TryModels({ area, models, catalogue }: { area: AreaOfMe; models: readonly ModelOfCatalogue[]; catalogue: Catalogue }) {
  const { t } = useTexts()
  const known = useAnswer('models.places_to_try', { params: { area: area.id } })
  return (
    <section aria-labelledby="try-it" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="try-it" tabIndex={-1} className="mb-1 text-label-lg font-semibold">
        {t('models.try.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-label text-secondary">{t('models.try.what', { count: models.length })}</p>
      <KnownPart known={known} isSecond>
        {known.data && <Way data={known.data} refresh={known.refresh} at={known.at} models={models} catalogue={catalogue} />}
      </KnownPart>
    </section>
  )
}

function Way({ data, refresh, at, models, catalogue }: { data: WhereToTry; refresh(): Promise<void>; at: number | null; models: readonly ModelOfCatalogue[]; catalogue: Catalogue }) {
  const { t } = useTexts()
  const { studio, whyNot, areas } = data
  // the chat is for agents to which somebody may write
  const agents = catalogue.agents.filter(({ talks }) => talks)
  const [agentIs, setAgent] = useState('')
  const [placeIs, setPlace] = useState('')
  if (studio === null) return <p className="text-label">{t(`models.try.whyNot.${whyNot ?? 'none'}`)}</p>
  if (areas.length === 0) return <p className="text-label">{t('models.try.noArea')}</p>
  if (agents.length === 0) return <p className="text-label">{t(catalogue.agents.length === 0 ? 'models.try.noAgent' : 'models.try.nobodyTalks')}</p>
  const agent = agents.find((one) => agentKey(one) === agentIs) ?? agents[0]!
  const place = areas.find(({ id }) => id === placeIs) ?? areas[0]!
  const ready = readyIn(place, models)
  const roles = ready.flatMap(({ role }) => role ?? [])
  const missing = ready.flatMap((one) => (one.role === null && one.why === 'no_role' ? [one.one] : []))
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap gap-4">
        <div className="w-full sm:w-80">
          <Field field="agent" label={t('models.try.agent')} error={null}>
            {(shared) => (
              <select {...shared} value={agentKey(agent)} onChange={(event) => setAgent(event.target.value)}>
                {agents.map((one) => (
                  <option key={agentKey(one)} value={agentKey(one)}>
                    {t('models.choose.form.agent.of', { agent: visible(one.title), package: visible(one.packageTitle) })}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        {areas.length > 1 && (
          <div className="w-full sm:w-64">
            <Field field="place" label={t('models.try.area')} error={null}>
              {(shared) => (
                <select {...shared} value={place.id} onChange={(event) => setPlace(event.target.value)}>
                  {areas.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {visible(name)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        )}
      </div>
      <ul className="space-y-1 text-label">
        {ready.map((one) => (
          <li key={placeOf(one.one)} className="wrap-anywhere" data-ready={one.role ?? one.why}>
            <span className="font-semibold">{visible(one.one.model)}</span>: {saidOf(t, one, place)}
          </li>
        ))}
      </ul>
      {missing.length > 0 && !place.canAdd && <p className="text-label">{t('models.try.ask', { area: visible(place.name) })}</p>}
      <div className="flex flex-wrap items-center gap-3">
        {missing.length > 0 && place.canAdd && <GiveRoles key={place.id} place={place} missing={missing} at={at} refresh={refresh} />}
        {roles.length > 0 && (
          <ButtonLink look={missing.length === 0 ? 'main' : 'usual'} href={studioPath(studio, { area: place.id, agent, roles })} target="_blank" rel="noreferrer">
            {t('models.try.open', { count: roles.length })}
          </ButtonLink>
        )}
      </div>
    </div>
  )
}

function saidOf(t: ReturnType<typeof useTexts>['t'], one: Ready, { name }: PlaceToTry): string {
  if (one.role !== null) return t('models.try.has', { role: visible(one.role), area: visible(name) })
  return t(`models.try.${one.why}`, { area: visible(name), connection: visible(one.one.connection) })
}

/** Each of them gets a role that no agent has, so nothing else in that area changes. */
function GiveRoles({ place, missing, at, refresh }: { place: PlaceToTry; missing: readonly ModelOfCatalogue[]; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const done = useRef(new Set<string>())
  const waits = useRef(false)
  const give = async (one: ModelOfCatalogue, reason: string, taken: Set<string>): Promise<void> => {
    for (let turn = 1; ; turn += 1) {
      const role = roleToTry(one, taken)
      taken.add(role)
      try {
        const { state } = await client('settings.set', { params: { area: place.id, name: `models.${role}` }, body: { value: choiceToTry(one), replaces: null, reason } })
        waits.current ||= state === 'waits'
        done.current.add(placeOf(one))
        return
      } catch (error) {
        // a role that somebody had and took away again has a history
        if (!(error instanceof ApiError && error.reason === 'behind') || turn === MOST_NAMES) throw error
      }
    }
  }
  return (
    <ReasonDialog
      label={t('models.try.give', { count: missing.length })}
      look="main"
      title={t('models.try.give.title', { area: visible(place.name) })}
      confirm={t('models.try.give.now')}
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        done.current = new Set()
        waits.current = false
      }}
      send={async (reason) => {
        const taken = new Set(place.models.map(({ role }) => role))
        // what was done before something went wrong is not done twice
        for (const one of missing) if (!done.current.has(placeOf(one))) await give(one, reason, taken)
      }}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void refresh()}
      at={at}
      hasArrived={() => missing.every((one) => place.models.some((there) => placeOf(there) === placeOf(one)))}
      said={() => t(waits.current ? 'changes.said.waits' : 'models.try.given')}
      onDone={() => void refresh()}
      goesAway={() => document.getElementById('try-it')}
    >
      <ul className="list-disc space-y-1 ps-5 text-label">
        {missing.map((one) => (
          <li key={placeOf(one)} className="wrap-anywhere">
            {t('models.try.give.one', { model: visible(one.model), role: roleToTry(one, place.models.map(({ role }) => role)) })}
          </li>
        ))}
      </ul>
      <p className="text-label">{t('models.try.give.more')}</p>
    </ReasonDialog>
  )
}
