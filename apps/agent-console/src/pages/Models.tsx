/** `areas/<area>/models`: which model plays each role, which ones step in for it, and with which values they work (docs/agents/models.md). */
import { useMemo, useState } from 'react'
import { draftOf } from '../models/draft.ts'
import { RoleCard } from '../models/pages/RoleCard.tsx'
import { areaPath } from '../state/address.ts'
import { EVERY_MS, useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { ListField, ListForm, useIsLong } from '../ui/ListForm.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { type ConsolePageProps, maySee } from './index.ts'

/** While a model is tested, and somebody waits for how it ends. */
const SOON_MS = 4_000
/** Of the roles, before somebody asks for the others. */
const FIRST_ROLES = 20
const FEW_ROLES = 6

export function Models({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const search = address.query().get('search') ?? ''
  const [isTesting, setTesting] = useState(false)
  const known = useAnswer('models.list', { params: { area: area.id } }, { every: isTesting ? SOON_MS : EVERY_MS })
  const [shown, setShown] = useState(FIRST_ROLES)
  const { data } = known
  const isRunning = data?.roles.some(({ models }) => models.some((one) => one.isTesting)) ?? false
  if (isRunning !== isTesting) setTesting(isRunning)
  const isLong = useIsLong(search !== '' || (data?.roles.length ?? 0) > FEW_ROLES)
  const found = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter((word) => word !== '')
    return (data?.roles ?? []).filter(({ role, models, packages }) => {
      const text = [role, ...packages, ...models.flatMap(({ connection, model }) => [connection, model])].join(' ').toLowerCase()
      return words.every((word) => text.includes(word))
    })
  }, [data, search])
  const hasMainList = data?.roles.some(({ role, models }) => role === 'main' && models.length > 1) ?? false
  return (
    <Page title={t('models.title')} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('models.what')}</p>
      {data && data.roles.every(({ setting }) => setting === null) && maySee({ needs: 'settings.set' }, area.roles) && (
        <div className="mb-6 max-w-4xl">
          <Notice>{t('models.closed.off')}</Notice>
        </div>
      )}
      {data && isLong && (
        <ListForm
          values={{ search }}
          from=""
          found={{ count: found.length, hasMore: found.length > shown, nothing: t('models.nothing') }}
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
        <div className="grid max-w-4xl gap-6">
          {found.length === 0 && <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{t('models.nothing')}</p>}
          {found.slice(0, shown).map((role) => (
            <RoleCard key={role.role} area={area} me={me} role={role} connections={data.connections} timeZone={data.timeZone} hasMainList={hasMainList} known={known} models={modelsOfConnection(data)} />
          ))}
          {found.length > shown && (
            <Button className="justify-self-start" onClick={() => setShown(shown + FIRST_ROLES)}>
              {t('models.more', { count: found.length - shown })}
            </Button>
          )}
        </div>
      )}
    </Page>
  )
}

/** The names of the models that the area uses already, by their connection: to choose from when somebody adds one. */
function modelsOfConnection({ roles }: { roles: ReadonlyArray<{ writes: boolean; models: ReadonlyArray<{ connection: string; model: string }>; setting: { value?: unknown } | null }> }): ReadonlyMap<string, readonly string[]> {
  const names = new Map<string, Set<string>>()
  for (const { writes, models, setting } of roles) if (writes) for (const { connection, model } of [...models, ...draftOf(setting?.value ?? null).models]) names.set(connection, (names.get(connection) ?? new Set()).add(model))
  return new Map([...names].map(([connection, models]) => [connection, [...models].toSorted()]))
}
