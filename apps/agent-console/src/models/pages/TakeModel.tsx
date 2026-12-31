/** Gives a model of the catalogue to a role. It goes to the card of the role as a change that nobody has saved: there it is tested, and saved with a reason. */
import { useRef, useState } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type Catalogue, type ModelOfCatalogue, whyNot } from '../catalogue.ts'
import { endText, labelsIn } from '../catalogue-words.ts'
import { type Draft, keyOf, type ModelsOfArea, MOST_MODELS, type OneModel, REASONS, type Role, savedDraft, withModel, withoutModel } from '../draft.ts'
import { keptOf, takeTo } from '../kept.ts'
import { knownModels } from '../levels.ts'

type How = 'first' | 'next'
/** Before the page of the models asks for a search. */
const FEW_ROLES = 20

export interface TakeProps {
  area: AreaOfMe
  model: ModelOfCatalogue
  catalogue: Catalogue
  /** Null: this person cannot change what the roles have, or nothing is known yet. */
  list: ModelsOfArea | null
  /** What the role has to know of a model that the catalogue does not have, or not completely. */
  values?: Partial<OneModel>
}

const draftNow = (area: string, role: Role): Draft => keptOf(area, role.role)?.draft ?? savedDraft(role)
/** Roles whose models a person can change on the page now. */
const openRoles = ({ roles }: ModelsOfArea): Role[] => roles.filter(({ writes, setting }) => writes && setting !== null && setting.may === 'free' && setting.waits === null)

/** What the draft becomes. Null: the model is there already. */
export function taken(draft: Draft, one: OneModel, how: How): Draft | null {
  const at = draft.models.findIndex((other) => keyOf(other) === keyOf(one))
  if (how === 'next') return at === -1 ? withModel(draft, draft.models.length, one) : null
  if (at === 0) return null
  return withModel(at === -1 ? draft : withoutModel(draft, at), 0, one)
}

/** Whether this person gives models to roles here. While a change of a role waits, it can still get another model later. One that the settings file keeps never can. */
export function mayChoose(area: AreaOfMe, list: ModelsOfArea | null): boolean {
  const isKept = list !== null && list.roles.length > 0 && list.roles.every(({ setting }) => setting?.may === 'locked')
  return list !== null && !isKept && maySee({ needs: 'settings.set' }, area.roles)
}

export function TakeModel({ area, model, catalogue, list, values }: TakeProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const connection = catalogue.connections.find(({ name }) => name === model.connection)
  // a name of the list is the one of the vendor. One that a role or the area has written down is the one of the deployment already
  const asksForName = connection?.kind === 'azure-openai' && model.usedIn.length === 0 && model.facts === null
  const roles = list ? openRoles(list) : []
  const [role, setRole] = useState('')
  const [how, setHow] = useState<How>('first')
  const [deployment, setDeployment] = useState('')
  const [wrong, setWrong] = useState<Partial<Record<'role' | 'how' | 'deployment', string>>>({})
  const box = useRef<HTMLDivElement>(null)
  const next = useRef<Draft | null>(null)
  if (!list || !mayChoose(area, list) || whyNot(model) !== null) return null
  const name = visible(model.model)
  const chosen = roles.find((one) => one.role === role) ?? null
  const draft = chosen && draftNow(area.id, chosen)
  const hasNext = chosen !== null && chosen.role !== 'reserve' && draft!.models.length > 0
  const agents = catalogue.agents.filter((one) => one.role === role)
  const without = agents.filter(({ labels }) => labels.some((label) => !connection?.labels.includes(label)))
  const isReady = (): boolean => {
    const found: typeof wrong = {}
    next.current = null
    const named = deployment.trim()
    if (!chosen) found.role = t('models.choose.take.role.missing')
    if (asksForName && named === '') found.deployment = t('models.choose.take.deployment.missing')
    if (chosen && Object.keys(found).length === 0) {
      const isNamed = asksForName && named !== model.model
      const knownAs = isNamed ? model.model : (model.knownAs ?? undefined)
      const about = { connection: model.connection, model: asksForName ? named : model.model }
      // what another role says of this model holds for it here too, such as the price of its contract, and else what the last one said
      const there = knownModels(list).find((one) => keyOf(one) === keyOf(about)) ?? (model.before?.said as Partial<OneModel> | undefined) ?? values
      const as = hasNext ? how : 'first'
      if (as === 'next' && draft!.models.length >= MOST_MODELS) found.how = t('models.choose.take.full', { count: MOST_MODELS })
      else {
        next.current = taken(draft!, { ...about, ...(knownAs !== undefined && { knownAs }), ...there, when: REASONS }, as)
        if (!next.current) found[hasNext ? 'how' : 'role'] = t('models.choose.take.isThere')
      }
    }
    setWrong(found)
    const [first] = Object.keys(found)
    if (first !== undefined) box.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input, select)`)?.focus()
    return first === undefined
  }
  return (
    <ReasonDialog
      label={t('models.choose.take')}
      title={t('models.choose.take.title', { model: name })}
      confirm={t('models.choose.take.now')}
      confirmLook="main"
      reasonLabel={null}
      named={t('models.choose.take.of', { model: name })}
      onOpen={() => {
        setWrong({})
        setRole(roles.length === 1 ? roles[0]!.role : '')
        setHow('first')
        setDeployment(asksForName ? model.model : '')
      }}
      isReady={isReady}
      send={async () => takeTo(area.id, chosen!, next.current!)}
      failed={() => null}
      refresh={() => {}}
      at={null}
      said={() => t('models.choose.take.done', { model: name, role: visible(role) })}
      onDone={() => address.go(`${areaPath(area.id, 'models')}${list.roles.length > FEW_ROLES ? `?${new URLSearchParams({ search: role }).toString()}` : ''}`)}
    >
      <div ref={box} className="space-y-4">
        {roles.length === 0 ? (
          <p className="text-label">{t('models.choose.take.role.none')}</p>
        ) : (
          <Field field="role" label={t('models.choose.take.role')} error={wrong.role ?? null}>
            {(shared) => (
              <select {...shared} value={role} onChange={(event) => setRole(event.target.value)}>
                <option value="">{t('inbox.field.choose')}</option>
                {roles.map((one) => {
                  const [first] = draftNow(area.id, one).models
                  return (
                    <option key={one.role} value={one.role}>
                      {first ? t('models.choose.take.role.now', { role: visible(one.role), model: visible(first.model) }) : t('models.choose.take.role.empty', { role: visible(one.role) })}
                    </option>
                  )
                })}
              </select>
            )}
          </Field>
        )}
        {hasNext && (
          <Choices field="how" label={t('models.choose.take.how')} error={wrong.how ?? null}>
            {(['first', 'next'] as const).map((one) => (
              <label key={one} className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
                <input type="radio" name={`how-${model.connection}-${model.model}`} className="mt-0.5 size-4 shrink-0" checked={how === one} onChange={() => setHow(one)} />
                <span className="min-w-0 wrap-anywhere">{t(`models.choose.take.how.${one}`, { model: visible(draft!.models[0]!.model) })}</span>
              </label>
            ))}
          </Choices>
        )}
        {asksForName && (
          <Field field="deployment" label={t('models.choose.take.deployment')} hint={t('models.choose.take.deployment.hint', { model: name })} error={wrong.deployment ?? null}>
            {(shared) => <input {...shared} value={deployment} maxLength={2048} autoComplete="off" spellCheck={false} dir="ltr" onChange={(event) => setDeployment(event.target.value)} />}
          </Field>
        )}
        {((model.ends && model.ends.state !== 'later') || without.length > 0 || (model.tools?.yes === false && agents.some(({ tools }) => tools))) && (
          <Notice>
            {model.ends && model.ends.state !== 'later' && (
              <p className="wrap-anywhere">
                {endText(texts, model.ends)}. {model.ends.instead !== null && t('models.choose.ends.instead', { model: visible(model.ends.instead) })}
              </p>
            )}
            {model.tools?.yes === false && agents.some(({ tools }) => tools) && <p>{t('models.choose.take.noTools')}</p>}
            {without.slice(0, 5).map((agent) => (
              <p key={`${agent.package}/${agent.id}`} className="wrap-anywhere">
                {t('models.choose.take.labels', { agent: visible(agent.title), labels: labelsIn(texts, agent.labels.filter((label) => !connection?.labels.includes(label))) })}
              </p>
            ))}
          </Notice>
        )}
        {chosen && keptOf(area.id, role) && <p className="text-label">{t('models.choose.take.edited')}</p>}
        <p className="text-label text-secondary">{t('models.choose.take.more')}</p>
      </div>
    </ReasonDialog>
  )
}
