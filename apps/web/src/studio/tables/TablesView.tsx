/** The decision tables of a project (STU-9): a list of the rules that decide with one, and the table that the address names. */
import { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { EmptyState } from '../EmptyState'
import { PAGE_STACK } from '../layout'
import { ArrowLeft, FileInput, Library, Plus, Table2, TriangleAlert } from 'lucide-react'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SCROLLS } from '../changes/parts'
import { useKnownSession } from '../../shell/session'
import { draftKeeper, type DraftKeeper, type KeptDraft } from '../code/kept-drafts'
import { startsOn } from '../edit/new-things'
import { NewThingDialog } from '../edit/NewThingDialog'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { useNameInTitle } from '../project/title'
import type { ProjectViewProps } from '../project/views'
import { CopyBadge } from '../table-library/CopyBadge'
import { useProjectLibrary } from '../table-library/use-project-library'
import { newTable, pathOfRule, ruleIn, tablesOf, type RuleFile } from './rule-file'
import { TableEditor } from './TableEditor'
import { useMapStates } from './use-map-states'
import type { KeptTable } from './table-store'

/** Few projects have such a file, so its reader is loaded when somebody asks for it. */
const DmnDialog = lazyPart(() => import('./DmnDialog').then(({ DmnDialog: dialog }) => ({ default: dialog })))
const ChooseDialog = lazyPart(() => import('../table-library/ChooseDialog').then(({ ChooseDialog: dialog }) => ({ default: dialog })))

export default function TablesView({ project, version, files, read, findings, mayEdit, onReload, client = platform, keeper }: ProjectViewProps & { client?: StudioClient; keeper?: DraftKeeper }) {
  const { t } = useTranslation()
  const leadOn = useWayFromHere()
  const org = useCurrentOrg()
  const query = new URLSearchParams(useShellSearch())
  const { rules } = read.package.model
  const tables = useMemo(() => tablesOf(rules), [rules])
  const stateOf = useMapStates(client, { orgId: org.orgId, projectId: project.id, version }, rules)
  const open = query.get('rule')
  const file = useMemo(() => (open === null ? null : ruleIn(files, open, rules)), [files, open, rules])
  /** A table that no version has yet, with what this browser kept of it. */
  const [fresh, setFresh] = useState<{ file: RuleFile; begun?: KeptTable } | null>(null)
  const shown = file ?? (mayEdit && fresh?.file.rule.id === open ? fresh.file : null)
  useNameInTitle(shown?.rule.title ?? null)
  const [isMaking, setMaking] = useState(false)
  const [isReading, setReading] = useState(false)
  const [isChoosing, setChoosing] = useState(false)
  const library = useProjectLibrary(client, { orgId: org.orgId, projectId: project.id }, version)
  const others = library?.value?.others ?? []
  const [saidBy, setSaidBy] = useState('')
  const openNew = (next: NonNullable<typeof fresh>, options?: { replace: boolean }) => {
    setFresh(next)
    navigateShell(hrefOf(next.file.rule.id), options)
  }
  const goOnWith = (kept: KeptTable, options?: { replace: boolean }) => { if (kept.table?.head) openNew({ file: { rule: kept.table.head, text: '' }, begun: kept }, options) }
  const hrefOf = (rule: string | null) => studioProjectPath(org.slug, project.id, 'tables', { rule })
  const placeIn = (rule: string) => (variant: string | null, row: string | null = null) => studioProjectPath(org.slug, project.id, 'tables', { rule, variant, row })
  const back = <p><ShellLink href={hrefOf(null)} className={`${LINK} inline-flex items-center gap-1.5 py-1`} data-tables-back=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.tables.back')}</ShellLink></p>
  if (shown) {
    return (
      <TableEditor
        key={shown.rule.id} project={project} version={version} file={shown} files={files} begun={shown === fresh?.file ? fresh.begun : undefined} openRow={query.get('row')} openVariant={query.get('variant')} hrefOf={placeIn(shown.rule.id)} rules={rules} mayEdit={mayEdit} client={client} keeper={keeper} library={library} back={back}
        stateOf={stateOf} onReload={onReload} onOtherId={(kept) => goOnWith(kept, { replace: true })}
      />
    )
  }
  const createButton = mayEdit && (
    <div className="flex min-w-0 flex-wrap gap-2">
      <PrimaryButton onClick={() => setMaking(true)} className="gap-1.5" data-new-table=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.tables.new.open')}</PrimaryButton>
      <SecondaryButton onClick={() => setReading(true)} className="gap-1.5" data-open-dmn=""><FileInput aria-hidden="true" className="size-4 shrink-0" />{t('studio.tables.dmn.from')}</SecondaryButton>
      {others.length > 0 && <SecondaryButton onClick={() => setChoosing(true)} className="gap-1.5" data-choose-from-library=""><Library aria-hidden="true" className="size-4 shrink-0" />{t('studio.tableLibrary.choose.open')}</SecondaryButton>}
    </div>
  )
  /** Rules that nobody can read are not in the package, and one of them may have the table that is looked for. */
  const broken = [...read.package.broken].filter((path) => path.startsWith(pathOfRule('').replace(/\.yaml$/, '')))
  return (
    <div className={SCROLLS} data-keeps-place="page" data-tables={tables.length} data-ready="">
      <div className={PAGE_STACK}>
        <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
            <h2 tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.tables.title')}</h2>
            <p className="text-secondary">{t('studio.tables.about')}</p>
          </div>
          {tables.length > 0 && createButton}
        </div>
        {open !== null && <p role="alert" className="wrap-anywhere" data-table-missing="">{t('studio.tables.missing', { rule: open })}</p>}
        {mayEdit && <KeptTables project={project.id} rules={rules} keeper={keeper} onGoOn={goOnWith} />}
        {tables.length === 0 && (
          <EmptyState inset={false} icon={Table2} data-no-tables="">
            <p className="max-w-md text-label text-secondary">{t(mayEdit ? 'studio.tables.none' : 'studio.tables.noneToRead')}</p>
            {createButton}
          </EmptyState>
        )}
        <ul role="list" className="grid min-w-0 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {tables.map((rule) => {
            const { id, title, description, table } = rule
            const state = stateOf(rule)
            const wrong = findings.filter((one) => one.file === pathOfRule(id)).length
            return (
              <li key={id} className="relative flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1 hover:border-accent focus-within:border-focus sm:p-5" data-table={id}>
                <h3 className="font-semibold"><ShellLink href={hrefOf(id)} className="text-label-lg text-accent after:absolute after:inset-0 after:rounded-xl"><span dir="auto" className="wrap-anywhere">{title}</span></ShellLink></h3>
                {description && <p dir="auto" className="line-clamp-2 text-secondary wrap-anywhere">{description}</p>}
                <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-secondary">
                  <span>{t('studio.tables.rows', { count: table.rows.length })}</span>
                  {table.variants && <span data-table-variants={table.variants.of.length}>{t('studio.tables.variants.count', { count: table.variants.of.length })}</span>}
                  {state !== 'asking' && state !== 'unknown' && <span className="rounded-full bg-sunken px-2 py-0.5 font-medium" data-table-state={state}>{t(`studio.map.state.${state}`)}</span>}
                  {wrong > 0 && <span className="inline-flex items-center gap-1 font-medium text-foreground" data-table-findings-count={wrong}><TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-info" />{t('studio.tables.wrong', { count: wrong })}</span>}
                  <CopyBadge of={library?.value?.tables.find(({ name }) => name === id)} />
                </p>
              </li>
            )
          })}
        </ul>
        {broken.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1" data-broken-rules={broken.length}>
            <p>{t('studio.tables.broken', { count: broken.length })}</p>
            <ul role="list">{broken.map((path) => <li key={path}><ShellLink href={studioProjectPath(org.slug, project.id, 'code', { file: path })} className={`${LINK} font-mono wrap-anywhere`}>{path}</ShellLink></li>)}</ul>
          </div>
        )}
      </div>
      {isReading && (
        <Suspense fallback={null}>
          <DmnDialog
            files={files} version={version} day={startsOn(files)} onClose={() => setReading(false)}
            onOpen={(next) => {
              setReading(false)
              openNew(next)
            }}
          />
        </Suspense>
      )}
      {isChoosing && (
        <Suspense fallback={null}>
          <ChooseDialog
            client={client} project={project} others={others} onClose={() => setChoosing(false)}
            onTaken={({ name }) => {
              setChoosing(false)
              library?.again()
              void onReload().then(() => leadOn(hrefOf(name)))
            }}
          />
        </Suspense>
      )}
      {isMaking && (
        <NewThingDialog
          part="rules" files={files} problem={null} heading={t('studio.tables.new.title')} onClose={() => setMaking(false)}
          onMake={(id, title) => {
            setMaking(false)
            openNew({ file: newTable(id, { title, saidBy: saidBy.trim(), files, day: startsOn(files) }) })
          }}
          more={{
            isMissing: saidBy.trim() === '',
            fields: (isAsked) => (
              <TextField
                id="new-table-said-by" label={t('studio.tables.new.saidBy')} dir="auto" value={saidBy} maxLength={PACKAGE_LIMITS.value} autoComplete="off" onChange={(event) => setSaidBy(event.target.value)}
                hint={t('studio.tables.new.saidByHint')} error={isAsked && saidBy.trim() === '' ? t('studio.tables.new.noSaidBy') : null} data-new-table-said-by=""
              />
            ),
          }}
        />
      )}
    </div>
  )
}

/** The new tables that this person began here and never saved. Those of a rule that is there are offered on its own page. */
function KeptTables({ project, rules, keeper, onGoOn }: { project: string; rules: Readonly<Record<string, unknown>>; keeper?: DraftKeeper; onGoOn(kept: KeptDraft): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const userId = useKnownSession().session?.user.id ?? ''
  const [kept, setKept] = useState<readonly KeptDraft[]>([])
  const own = useMemo(() => keeper ?? draftKeeper({ userId, orgId, projectId: project }), [keeper, userId, orgId, project])
  useEffect(() => {
    let isGone = false
    // A browser that keeps nothing has nothing to offer
    const look = () => own.list().then((all) => { if (!isGone) setKept(all) }, () => undefined)
    void look()
    // Somebody who has just left such a table: it is still being written, and can be offered a moment later
    const again = setTimeout(look, 1_000)
    return () => {
      isGone = true
      clearTimeout(again)
      own.close()
    }
  }, [own])
  const news = kept.filter(({ table }) => table?.head && !Object.hasOwn(rules, table.rule))
  const title = useRef<HTMLHeadingElement>(null)
  const id = useId()
  if (news.length === 0) return null
  return (
    <section aria-labelledby="kept-new-tables" className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-fill-selected p-3 sm:p-4" data-kept-tables={news.length}>
      <h3 ref={title} tabIndex={-1} id="kept-new-tables" className="text-title font-semibold outline-none">{t('studio.tables.new.kept')}</h3>
      <ul role="list" className="grid min-w-0 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {news.map((draft, nth) => (
          <li key={draft.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" data-kept-table={draft.table!.rule}>
            <p id={`${id}-${nth}`} dir="auto" className="min-w-0 flex-1 basis-72 wrap-anywhere">{t('studio.tables.new.keptOne', { title: draft.table!.head!.title, time: formatDateTime(new Date(draft.at).toISOString()) })}</p>
            <div role="group" aria-labelledby={`${id}-${nth}`} className="flex flex-wrap gap-2">
              <PrimaryButton onClick={() => onGoOn(draft)}>{t('studio.code.kept.goOn')}</PrimaryButton>
              <SecondaryButton onClick={() => {
                title.current?.focus()
                setKept(kept.filter(({ id }) => id !== draft.id))
                void own.forget(draft.id).catch(() => undefined)
              }}>{t('studio.code.kept.throwAway')}</SecondaryButton>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
