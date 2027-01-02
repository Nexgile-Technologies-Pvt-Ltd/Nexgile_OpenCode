/** `areas/<area>/models`: which model plays each role, which ones step in for it, with which values they work, and the providers behind them (docs/agents/models.md). */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useMemo, useState } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import { withLateTexts } from '../../i18n/index.ts'
import { endingIn, EVERY_CATALOGUE_MS } from '../catalogue.ts'
import { type Connection, keyOf, type ModelsOfArea, savedDraft, type Tested, testOfOne } from '../draft.ts'
import { knownModels } from '../levels.ts'
import { type Added, broughtProvider } from '../kept.ts'
import { ProviderCard } from './ProviderCard.tsx'
import { RoleCard } from './RoleCard.tsx'
import { areOpen } from '../used-by.ts'
import { whereOf } from '../where.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { EVERY_MS, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'

/** While a model is tested, and somebody waits for how it ends. */
const SOON_MS = 4_000
/** While the tests of a package run. */
const TESTS_MS = 10_000
/** Before somebody asks for the others. */
const FIRST_ROLES = 20
const FIRST_PROVIDERS = 20
const FEW_ROLES = 6
const FEW_PROVIDERS = 8
const FEW_BESIDE = 3

// the page of the roles stays small (`scripts/size-budget.ts`)
const CARD = { path: 'models/choose-card', load: async () => (await withLateTexts(import('./ChooseCard.tsx'), 'models', 'models.choose', 'models.goesTo', 'models.kind')).ChooseCard }
const TIMES = { path: 'models/times', load: async () => (await withLateTexts(import('./ModelTimes.tsx'), 'times')).ModelTimes }
const ENDING = { path: 'models/ending', load: async () => (await withLateTexts(import('./EndingModels.tsx'), 'models', 'models.choose')).EndingModels }

const TRANSLATIONS = { path: 'models/translations', load: async () => (await withLateTexts(import('./TranslationsCard.tsx'), 'agents.stop', 'agents.stop.covers', 'alerts', 'budgets', 'changes', 'models.translations', 'setting.answering', 'unsure')).TranslationsCard }

export function RolesAndProviders({ area, me }: ConsolePageProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  usePlace()
  const search = address.query().get('search') ?? ''
  const [every, setEvery] = useState(EVERY_MS)
  const known = useAnswer('models.list', { params: { area: area.id } }, { every })
  const catalogue = useAnswer('models.catalogue', { params: { area: area.id } }, { every: EVERY_CATALOGUE_MS })
  const [askedRoles, setShown] = useOpened('roles', FIRST_ROLES)
  const shown = useLinesShown(askedRoles)
  const [askedProviders, setShownProviders] = useOpened('providers', FIRST_PROVIDERS)
  const shownProviders = useLinesShown(askedProviders)
  /** Somebody has just added it, and wants to know whether this model of it answers. */
  const [added, setAdded] = useState<Added | null>(() => broughtProvider(area.id))
  const { data } = known
  const isTesting = data?.roles.some(({ models }) => models.some((one) => one.isTesting)) ?? false
  const next = isTesting ? SOON_MS : data?.roles.some(({ usedBy }) => usedBy.some(areOpen)) ? TESTS_MS : EVERY_MS
  if (next !== every) setEvery(next)
  const isLong = useIsLong(search !== '' || (data?.roles.length ?? 0) > FEW_ROLES || (data?.connections.length ?? 0) > FEW_PROVIDERS)
  const [found, providers] = useMemo(() => {
    const words = lookedFor(search).split(/\s+/).filter((word) => word !== '')
    const fits = (...parts: readonly string[]): boolean => words.every((word) => lookedFor(parts.join(' ')).includes(word))
    return [
      (data?.roles ?? []).filter(({ role, models, packages }) => fits(role, ...packages, ...models.flatMap(({ connection, model }) => [connection, model]))),
      (data?.connections ?? []).filter((one) => fits(one.name, whereOf(texts, one), ...one.labels, ...one.tested.map(({ model }) => model))),
    ]
  }, [data, search, texts])
  const uses = useMemo(() => usesOf(data), [data])
  const toChoose = useMemo(() => knownModels(data), [data])
  const elsewhere = useMemo(() => new Map((catalogue.data?.models ?? []).map((one) => [keyOf(one), one])), [catalogue.data])
  const hasMainList = data?.roles.some(({ role, models }) => role === 'main' && models.length > 1) ?? false
  // first what somebody has just added, then what the roles work with, and last what the settings file has beside that
  const placeOf = ({ name, from }: Connection): number => (name === added?.name ? 0 : uses.has(name) ? 1 : from === 'page' ? 2 : 3)
  const inOrder = providers.toSorted((a, b) => placeOf(a) - placeOf(b))
  const count = found.length + providers.length
  const beside = search === '' && <OpenPage page={CARD} area={area.id} known={catalogue} />
  /** Below many providers nobody would find it. */
  const isFirst = providers.length > FEW_BESIDE
  return (
    <Page title={t('models.title')} known={known} actions={data?.canAdd && maySee({ needs: 'models.save_connection' }, area.roles) && <LinkButton look="main" to={areaPath(area.id, 'models', 'add')}>{`+ ${t('models.provider.add')}`}</LinkButton>}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('models.what')}</p>
      {data && data.roles.every(({ setting }) => setting === null) && maySee({ needs: 'settings.set' }, area.roles) && (
        <div className="mb-6 max-w-4xl">
          <Notice><SettingsOff area={area} says="models.closed.off" /></Notice>
        </div>
      )}
      {data && catalogue.data && endingIn(catalogue.data).length > 0 && <OpenPage page={ENDING} area={area.id} catalogue={catalogue.data} />}
      {data && isLong && (
        <ListForm
          values={{ search }}
          from=""
          found={{ count, hasMore: found.length > shown || providers.length > shownProviders, nothing: t('models.nothing') }}
          send={t('models.search.now')}
          onSend={(values) => address.go(`${areaPath(area.id, 'models')}${values.search === '' ? '' : `?${new URLSearchParams({ search: values.search! }).toString()}`}`)}
          className="max-w-3xl"
        >
          <ListField label={t('models.search')} className="min-w-0 flex-1 basis-64">
            <input type="search" name="search" defaultValue={search} maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
        </ListForm>
      )}
      {data && (
        <div className="grid max-w-4xl grid-cols-[minmax(0,1fr)] items-start gap-6 xl:max-w-7xl xl:grid-cols-[minmax(0,1fr)_minmax(0,27rem)]">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            {count === 0 && search !== '' && <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('models.nothing')}</p>}
            {found.slice(0, shown).map((role) => (
              <RoleCard key={role.role} area={area} me={me} role={role} connections={data.connections} timeZone={data.timeZone} listDay={data.priceList.day} hasMainList={hasMainList} known={known} packageTests={data.tests} models={modelsOfConnection(data)} knownModels={toChoose} canAdd={data.canAdd} elsewhere={elsewhere} />
            ))}
            {found.length > shown && (
              <Button className="justify-self-start" onClick={() => setShown(shown + FIRST_ROLES)}>
                {t('models.more', { count: found.length - shown })}
              </Button>
            )}
            {search === '' && <OpenPage page={TIMES} area={area.id} />}
            {search === '' && isHere({ feature: 'translations' }, area) && isHere({ feature: 'settings' }, area) && maySee({ needs: 'settings.list' }, area.roles) && <OpenPage page={TRANSLATIONS} area={area} roles={data.roles} />}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            {isFirst && beside}
            <section aria-label={t('models.provider.list')} hidden={providers.length === 0 && search !== ''} className="grid grid-cols-[minmax(0,1fr)] gap-4">
              {data.newOnes.map(({ name, by, reason }) => (
                <Notice key={name} titleId={`waits-${name}`} title={t('models.provider.new.waits', { name: visible(name) })}>
                  <p className="wrap-anywhere">
                    {visible(by.name ?? t('shell.somebody'))}: {visible(reason)}
                  </p>
                  {maySee({ needs: 'settings.proposals' }, area.roles) && (
                    <Link to={areaPath(area.id, 'changes')} aria-describedby={`waits-${name}`} className="font-medium underline underline-offset-2">
                      {t('models.closed.changes')}
                    </Link>
                  )}
                </Notice>
              ))}
              {data.connections.length === 0 && <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t(data.canAdd ? 'models.provider.none' : 'models.connections.none')}</p>}
              {inOrder.slice(0, shownProviders).map((one) => (
                <ProviderCard
                  key={one.name}
                  area={area}
                  me={me}
                  connection={one}
                  tests={uses.get(one.name)?.tests ?? []}
                  roles={uses.get(one.name)?.roles ?? []}
                  canAdd={data.canAdd}
                  timeZone={data.timeZone}
                  known={known}
                  first={added?.name === one.name && added.model !== '' ? added.model : null}
                  begun={() => setAdded({ name: one.name, model: '' })}
                />
              ))}
              {providers.length > shownProviders && (
                <Button className="justify-self-start" onClick={() => setShownProviders(shownProviders + FIRST_PROVIDERS)}>
                  {t('models.provider.more', { count: providers.length - shownProviders })}
                </Button>
              )}
            </section>
            {!isFirst && beside}
          </div>
          <p className="text-label text-secondary xl:col-span-2">{t('models.zone', { zone: data.timeZone })}</p>
        </div>
      )}
    </Page>
  )
}

/** The names of the models that the area uses already, by their connection: to choose from when somebody adds one. */
function modelsOfConnection({ roles }: Pick<ModelsOfArea, 'roles'>): ReadonlyMap<string, readonly string[]> {
  const names = new Map<string, Set<string>>()
  for (const role of roles) if (role.writes) for (const { connection, model } of [...role.models, ...savedDraft(role).models]) names.set(connection, (names.get(connection) ?? new Set()).add(model))
  return new Map([...names].map(([connection, models]) => [connection, [...models].toSorted()]))
}

/** What the roles have of each connection, and how each model of them is tested: with the values of its role, and the same test once. */
function usesOf(data: ModelsOfArea | undefined): ReadonlyMap<Connection['name'], { roles: string[]; tests: Tested[] }> {
  const uses = new Map<string, { roles: string[]; tests: Tested[] }>()
  const seen = new Set<string>()
  for (const role of data?.roles ?? []) {
    const draft = savedDraft(role)
    const { easy, hard, decides } = draft.values.levels ?? {}
    for (const one of [...draft.models, ...[easy, hard, decides].flatMap((one) => one ?? [])]) {
      const { connection } = one
      const use = uses.get(connection) ?? { roles: [], tests: [] }
      uses.set(connection, use)
      if (!use.roles.includes(role.role)) use.roles.push(role.role)
      const test = testOfOne(one, draft.values)
      const key = JSON.stringify(test)
      if (!role.writes || seen.has(key)) continue
      seen.add(key)
      use.tests.push(test)
    }
  }
  return uses
}
