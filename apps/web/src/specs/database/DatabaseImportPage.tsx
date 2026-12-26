/**
 * An imported database, `/o/:orgSlug/specs/:projectKey/database/:importId` (DBR-1.2), for everyone who reads the project:
 *
 * - what the newest version holds, and the versions before it (`?version=…`): the changes against the one before, the
 *   places where something that looks like a secret was hidden, the objects whose text the database keeps encrypted, and
 *   what the script had no right to read;
 * - how its routines differ from the project's repositories (`DatabaseComparison.tsx`);
 * - with `?file=…` one of its files (`ImportedFile.tsx`) instead.
 *
 * People allowed `repositories.manage` import a new version here and delete the import, as in the project's settings. An
 * import of another project, and one that is gone, is WEB-01's not-found page.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeImportDetail, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { databaseFilePath, databaseImportPath, designPath } from '../paths'
import { projectAllows } from '../permissions'
import { ImportComparison, OpenList } from './DatabaseComparison'
import { Again } from './DatabaseImports'
import { ImportedFile } from './ImportedFile'
import { databaseWithVersion, exportTime, importIsWorking, importProblem } from './model'
import { DeleteImportDialog, OffNotice, PendingUpload, UploadExport } from './parts'

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  importId: string
  client: SpecsClient
}

export default function DatabaseImportPage({ projectKey, importId, client = platform }: { projectKey: string; importId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Loader org={org} project={project} importId={importId} client={client} />} />
}

function Loader({ org, project, importId, client }: PageProps) {
  const { t } = useTranslation()
  const search = new URLSearchParams(useShellSearch())
  const read = useCallback(() => client.call('specs.codeImports.get', { params: { orgId: org.orgId, importId } }), [client, importId, org.orgId])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const problem = state.status === 'error' ? importProblem(state.error) : null
  if (problem?.gone) return <NotFoundPage />
  // an import of another project, and uploaded code (RPO-17), has its own address
  if (state.status === 'ready' && (state.value.projectId !== project.id || state.value.kind !== 'database')) return <NotFoundPage />
  const file = search.get('file')
  const sha = (name: string) => {
    const value = search.get(name)
    return value && /^[0-9a-f]{7,40}$/.test(value) ? value : null
  }
  const [commit, before] = [sha('commit'), sha('before')]
  const asked = Number(search.get('version'))
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={state.status === 'ready' ? <span {...nameProps(state.value.name, 100)} /> : t('specs.database.title')}>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.database.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && importIsWorking(state.value) && <Again run={() => void reload(true)} />}
      {state.status === 'ready' && (file
        ? <ImportedFile key={`${file}@${before}..${commit}`} orgId={org.orgId} projectId={project.id} item={state.value} links={{ page: databaseImportPath(org.slug, project.key, importId), file: (path, at) => databaseFilePath(org.slug, project.key, importId, path, at) }} path={file} commit={commit} before={before} client={client} />
        : <ImportView org={org} project={project} item={state.value} asked={Number.isInteger(asked) && asked > 0 ? asked : null} client={client} onChanged={() => void reload(true)} />)}
    </ProjectFrame>
  )
}

function ImportView({ org, project, item, asked, client, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; item: CodeImportDetail; asked: number | null; client: SpecsClient; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const on = useFlag('specs.code_imports', org.orgId)
  const [deleting, setDeleting] = useState(false)
  const mayManage = projectAllows(project, 'repositories.manage')
  const ready = item.versions.filter((v) => v.ready !== null)
  const shown = ready.find((v) => v.number === asked) ?? item.current
  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6" data-database-page={item.id}>
      <section aria-labelledby={`${id}-about`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`}>
        <h2 id={`${id}-about`} className="text-label-lg font-semibold">{t('specs.database.about')}</h2>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.database.readOnly')}</p>
        {item.fullName && <p className="text-label-sm wrap-anywhere">{t('specs.database.namedAs')} <code className="font-mono" data-database-full-name="">{item.fullName}</code></p>}
        {!on && <OffNotice>{t('specs.database.off')}</OffNotice>}
        <PendingUpload item={item} />
        {mayManage && (
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            {on && <UploadExport to={{ orgId: org.orgId, importId: item.id }} client={client} label={t(item.current ? 'specs.database.newVersion' : 'specs.database.tryAgain')} waiting={item.latest?.state === 'processing'} onChanged={onChanged} />}
            <DangerButton onClick={() => setDeleting(true)} data-import-delete="">{t('specs.database.delete.confirm')}</DangerButton>
          </div>
        )}
      </section>
      {item.current && (
        <section aria-labelledby={`${id}-compare`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`}>
          <h2 id={`${id}-compare`} className="text-label-lg font-semibold">{t('specs.database.compare.title')}</h2>
          <ImportComparison key={item.current.number} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} item={item} client={client} />
        </section>
      )}
      {shown && (
        <section aria-labelledby={`${id}-version`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <h2 id={`${id}-version`} className="text-label-lg font-semibold">{t('specs.database.version', { version: formatNumber(shown.number) })}</h2>
            {ready.length > 1 && (
              <label className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
                {t('specs.database.chooseVersion')}
                <select
                  value={shown.number}
                  onChange={(event) => navigateShell(databaseImportPath(org.slug, project.key, item.id, Number(event.target.value)), { replace: true })}
                  className="h-9 max-w-full min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  data-database-version-select=""
                >
                  {ready.map((v) => <option key={v.number} value={v.number}>{t('specs.database.versionOption', { version: formatNumber(v.number), when: formatDateTime(v.ready!.at) })}</option>)}
                </select>
              </label>
            )}
          </div>
          <VersionDetails key={shown.number} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} importId={item.id} number={shown.number} before={ready.find((v) => v.number < shown.number)?.ready?.commitSha ?? null} client={client} />
        </section>
      )}
      {deleting && (
        <DeleteImportDialog
          orgId={org.orgId}
          item={item}
          client={client}
          onClose={() => setDeleting(false)}
          onDeleted={() => navigateShell(designPath(org.slug, project.key), { replace: true })}
        />
      )}
    </div>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-label-sm text-foreground/70">{label}</dt>
      <dd className="text-label-sm font-medium wrap-anywhere">{children}</dd>
    </div>
  )
}

/** What one version holds. `before` is the commit of the version before it: a changed file opens as its changes, one that went as it was. */
export function VersionDetails({ orgId, orgSlug, projectId, projectKey, importId, number, before, client }: { orgId: string; orgSlug: string; projectId: string; projectKey: string; importId: string; number: number; before: string | null; client: SpecsClient }) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.codeImports.version', { params: { orgId, importId, number } }), [client, importId, number, orgId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  if (state.status === 'loading') return <SkeletonRows rows={3} label={t('specs.database.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={importProblem(state.error)} onRetry={() => void reload(false)} />
  const v = state.value
  if (!v.ready) return null
  const { commitSha } = v.ready
  const at = exportTime(v.ready.exportedAt)
  const link = (path: string, to: { commit?: string; before?: string; line?: number } = {}) => (
    <ShellLink href={databaseFilePath(orgSlug, projectKey, importId, path, { commit: to.commit ?? commitSha, before: to.before, lines: to.line ? { from: to.line, to: to.line } : null })} className="font-mono font-medium text-accent underline underline-offset-4 wrap-anywhere">
      <bdi>{to.line ? `${path}:${to.line}` : path}</bdi>
    </ShellLink>
  )
  const paths = (name: string, title: string, list: { total: number; items: readonly string[] }, to: { commit?: string; before?: string } = {}) => (
    <OpenList name={name} title={title} total={list.total} items={list.items} row={(path) => <li key={path} className="min-w-0 p-3 text-label-sm wrap-anywhere">{link(path, to)}</li>} />
  )
  const { changes } = v.ready
  return (
    <div className="flex min-w-0 flex-col gap-4" data-database-version={v.number}>
      <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-2">
        <Fact label={t('specs.database.fact.database')}>{databaseWithVersion(v.ready.database, v.ready.server)}</Fact>
        <Fact label={t('specs.database.fact.objects')}>{formatNumber(v.ready.objects)}</Fact>
        {at && <Fact label={t('specs.database.fact.exported')}>{formatDateTime(at)}</Fact>}
        <Fact label={t('specs.database.fact.imported')}>{v.createdByName ? t('specs.database.fact.importedBy', { when: formatDateTime(v.ready.at), name: v.createdByName }) : formatDateTime(v.ready.at)}</Fact>
        <Fact label={t('specs.database.fact.file')}>{v.fileName}</Fact>
      </dl>
      {v.kinds.some((k) => k.objects > 0) && (
        <ul className="flex min-w-0 flex-wrap gap-2" aria-label={t('specs.database.kinds')} data-database-kinds="">
          {v.kinds.filter((k) => k.objects > 0).map((k) => <li key={k.kind} className="rounded-full border border-border px-2 py-0.5 text-label-sm">{k.kind} <span className="font-medium tabular-nums">{formatNumber(k.objects)}</span></li>)}
        </ul>
      )}
      {v.number > 1 && changes.added + changes.changed + changes.removed === 0 && <p className="text-label-sm" data-database-no-change="">{t('specs.database.noChange')}</p>}
      {paths('added', t(v.number === 1 ? 'specs.database.files' : 'specs.database.added', { total: formatNumber(v.changedFiles.added.total) }), v.changedFiles.added)}
      {paths('changed', t('specs.database.changed', { total: formatNumber(v.changedFiles.changed.total) }), v.changedFiles.changed, before ? { before } : {})}
      {paths('removed', t('specs.database.removed', { total: formatNumber(v.changedFiles.removed.total) }), v.changedFiles.removed, before ? { commit: before } : {})}
      <OpenList
        name="masked"
        title={t('specs.database.masked', { total: formatNumber(v.maskedPlaces.total) })}
        note={t('specs.database.maskedNote')}
        total={v.maskedPlaces.total}
        items={v.maskedPlaces.items}
        open
        row={(m) => <li key={`${m.path}:${m.line}`} className="min-w-0 p-3 text-label-sm wrap-anywhere">{link(m.path, { line: m.line })}</li>}
      />
      <OpenList
        name="not-readable"
        title={t('specs.database.notReadable', { total: formatNumber(v.unreadableObjects.total) })}
        note={t('specs.database.notReadableNote')}
        total={v.unreadableObjects.total}
        items={v.unreadableObjects.items}
        open
        row={(o) => <li key={o.path} className="min-w-0 p-3 text-label-sm wrap-anywhere"><span className="text-foreground/70">{o.kind}</span> {link(o.path)} <span className="text-foreground/70">{o.reason}</span></li>}
      />
      <OpenList
        name="missing-rights"
        title={t('specs.database.missing', { total: formatNumber(v.missingRights.length) })}
        note={t('specs.database.missingNote')}
        total={v.missingRights.length}
        items={v.missingRights}
        open
        row={(m) => <li key={m.what} className="min-w-0 p-3 text-label-sm wrap-anywhere"><span className="font-medium">{m.what}</span> <span className="text-foreground/70">{m.reason}</span></li>}
      />
    </div>
  )
}
