/**
 * Beside a table of a project (FLW-4): whether it comes from the library, which version this is, whether a newer one is there and what it
 * changes, and the way into the library for a table that other projects could use too.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Library } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioDecisionTableInfo, StudioProjectDecisionTable } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { studioTableLibraryPath } from '../paths'
import { Badge } from '../skills/parts'
import { differenceWords, ruleOf } from './library-words'
import { Refused } from './parts'
import { PutInDialog } from './PutInDialog'
import { TakeDialog } from './TakeDialog'
import { useTakeInto, type ProjectLibrary } from './use-project-library'

export interface FromLibraryProps {
  client: StudioClient
  project: { id: string; title: string }
  /** The version of the project that the page shows. */
  version: number
  rule: { id: string; title: string }
  library: ProjectLibrary
  mayEdit: boolean
  /** What the person has not saved yet is in no version, so the library cannot have it. */
  isUnsaved: boolean
  /** The project has a newer version by this. */
  onReload(): Promise<void>
}

const PANEL = 'flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1'
const counted = (count: number) => ({ count, number: formatNumber(count) })

/** What the newer version changes here, in one line, and how many tests of the project would not pass any more. */
function Newer({ client, project, table, onEffect }: Pick<FromLibraryProps, 'client' | 'project'> & { table: StudioDecisionTableInfo; onEffect(own: string): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { value, error, reading, again } = useRead(useCallback(async (signal: AbortSignal) => {
    const effect = await client.call('studio.decisionTables.effect', { params: { orgId, projectId: project.id, tableId: table.id } }, { signal })
    onEffect(effect.own)
    return effect
  }, [client, orgId, project.id, table.id, table.version, onEffect])) // eslint-disable-line react-hooks/exhaustive-deps -- another version has another effect
  const words = value?.before ? differenceWords(t, ruleOf(value.before), ruleOf(value.after)) : ''
  return (
    <>
      <p className="text-label-sm text-secondary wrap-anywhere" data-library-newer={table.version} data-ready={value ? '' : undefined}>
        {t('studio.tableLibrary.panel.newer', { version: formatNumber(table.version!) })} {words}
        {value && value.tests.failed > 0 && <span className="font-medium text-foreground" data-library-tests={value.tests.failed}> {t('studio.tableLibrary.panel.testsFail', counted(value.tests.failed))}</span>}
      </p>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
    </>
  )
}

export function FromLibrary({ client, project, version, rule, library, mayEdit, isUnsaved, onReload }: FromLibraryProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const [dialog, setDialog] = useState<'take' | 'put' | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [own, setOwn] = useState<string | null>(null)
  const taken = (number: number) => {
    setDialog(null)
    setSaid(t('studio.tableLibrary.panel.taken', { version: formatNumber(number) }))
    library.again()
    void onReload()
  }
  const { busy, error, take } = useTakeInto(client, { orgId, projectId: project.id }, (_saved, number) => taken(number))
  const { value } = library
  if (!value) {
    return (
      <section aria-labelledby="table-from-library" className={PANEL} data-from-library="reading">
        <h3 id="table-from-library" className="flex min-w-0 items-center gap-2 border-b border-border pb-2 text-label font-semibold"><Library className="size-4 shrink-0 text-accent" aria-hidden="true" />{t('studio.tableLibrary.panel.titleOwn')}</h3>
        {library.error === null ? <Reading text={t('studio.tableLibrary.panel.reading')} /> : <Problem error={library.error} reading={library.reading} onRetry={library.again} />}
      </section>
    )
  }
  const here: StudioProjectDecisionTable | undefined = value.tables.find(({ name }) => name === rule.id)
  const table = here?.table ?? null
  const isOlder = here?.is === 'copy' && table !== null && table.version !== null && here.version! < table.version
  const isCopy = here?.is === 'copy'
  const newer = isOlder ? table!.version! : null
  const link = table && <ShellLink href={studioTableLibraryPath(slug, table.id)} className={`${LINK} self-start py-1`} data-to-library="">{t('studio.tableLibrary.panel.open')}</ShellLink>
  const takeNow = () => {
    setSaid(null)
    // where the project has something else in the same place, a person has to say what holds
    if (own === 'conflict') return setDialog('take')
    take({ id: table!.id, title: table!.title, version: newer! }, 'ask', (refused) => { if (reasonOf(refused) === 'same_place_changed') setDialog('take') })
  }
  const mayPut = mayEdit && !isOlder && (here === undefined || here.is !== 'copy' || here.changed)
  const put = mayPut && (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <SecondaryButton onClick={() => { setSaid(null); setDialog('put') }} disabled={isUnsaved} data-library-put="">{t(table === null ? 'studio.tableLibrary.panel.put' : 'studio.tableLibrary.panel.putNext', { version: formatNumber((table?.newest ?? 0) + 1) })}</SecondaryButton>
      {isUnsaved && <p className="text-label-sm text-secondary" data-library-unsaved="">{t('studio.tableLibrary.panel.unsaved')}</p>}
    </div>
  )
  return (
    <section aria-labelledby="table-from-library" className={PANEL} data-from-library={here?.is ?? 'none'} data-library-version={here?.version ?? undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border pb-2">
        <h3 id="table-from-library" className="flex min-w-0 flex-1 items-center gap-2 text-label font-semibold"><Library className="size-4 shrink-0 text-accent" aria-hidden="true" />{t(isCopy ? 'studio.tableLibrary.panel.title' : 'studio.tableLibrary.panel.titleOwn')}</h3>
        {table && isCopy && <Badge look="plain" data-library-projects={table.projects}>{t('studio.tableLibrary.panel.projects', counted(table.projects))}</Badge>}
      </div>
      {here === undefined && <p className="text-label-sm text-secondary">{t('studio.tableLibrary.panel.none')}</p>}
      {here?.is === 'gone' && <p className="text-label-sm wrap-anywhere">{here.version === null ? t('studio.tableLibrary.panel.none') : t('studio.tableLibrary.panel.gone', { version: formatNumber(here.version) })}</p>}
      {here?.is === 'other' && <p className="text-label-sm wrap-anywhere">{t('studio.tableLibrary.panel.other', { name: written(table!.title) })}</p>}
      {isCopy && (
        <p className="text-label wrap-anywhere"><bdi className="font-semibold">{written(table!.title)}</bdi>{t('studio.tableLibrary.panel.version', { version: formatNumber(here.version!) })}</p>
      )}
      {isCopy && here.changed && <p className="text-label-sm wrap-anywhere" data-library-changed="">{t('studio.tableLibrary.panel.changed')}</p>}
      {isCopy && !isOlder && !here.changed && table!.version === here.version && <p className="text-label-sm text-secondary" data-library-newest="">{t('studio.tableLibrary.panel.newest')}</p>}
      {isOlder && <Newer client={client} project={project} table={table!} onEffect={setOwn} />}
      {table && table.waiting !== null && <p className="text-label-sm text-secondary" data-library-waiting={table.waiting}>{t('studio.tableLibrary.panel.waiting', { version: formatNumber(table.waiting) })}</p>}
      <SaidHere>{said !== null && <p className="text-label-sm font-medium" data-library-said="">{said}</p>}</SaidHere>
      <Refused error={error} />
      {(isOlder || (here?.is === 'other' && table!.version !== null)) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SecondaryButton onClick={() => { setSaid(null); setDialog('take') }} disabled={busy} data-library-difference="">{t('studio.tableLibrary.panel.difference')}</SecondaryButton>
          {isOlder && mayEdit && <PrimaryButton onClick={takeNow} disabled={busy} data-library-take={newer}>{t(busy ? 'studio.tableLibrary.take.taking' : 'studio.tableLibrary.take.button', { version: formatNumber(newer!) })}</PrimaryButton>}
        </div>
      )}
      {put}
      {link}
      {dialog === 'take' && table && <TakeDialog client={client} project={project} table={table} mayTake={mayEdit} onClose={() => setDialog(null)} onTaken={(_saved, number) => taken(number)} />}
      {dialog === 'put' && (
        <PutInDialog
          client={client} projectId={project.id} base={version} rule={rule} table={table} onClose={() => setDialog(null)} onRefused={library.again}
          onDone={({ table: { newest, waiting } }) => {
            setDialog(null)
            setSaid(t(waiting === null ? 'studio.tableLibrary.panel.wasThere' : 'studio.tableLibrary.panel.wasPut', { version: formatNumber(newest) }))
            library.again()
            void onReload()
          }}
        />
      )}
    </section>
  )
}
