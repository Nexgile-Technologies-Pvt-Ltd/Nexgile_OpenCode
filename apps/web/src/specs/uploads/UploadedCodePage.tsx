/**
 * Uploaded code, `/o/:orgSlug/specs/:projectKey/upload/:importId` (RPO-17), for everyone who reads the project:
 *
 * - what the newest version is, and the versions before it (`?version=…`): what it was called, its day, its tag, how many
 *   files it has, and what of the archive is not in it, each with the reason;
 * - what changed between two versions (`?from=…&to=…`; the two newest at first): the files that are new, that changed, which
 *   open as their changed lines, and that went;
 * - with `?file=…` one of its files (`database/ImportedFile.tsx`) instead.
 *
 * People allowed `repositories.manage` upload the next version here and delete the code, as in the project's settings;
 * whoever may edit the project's documents takes it into a cloud workspace of their own. Code of another project, and code
 * that is gone, is WEB-01's not-found page.
 */
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeImportDetail, CodeImportVersion, SpecProjectDetail } from '@nexgile/platform-client'
import { canCreateWorkspace, newWorkspacePath } from '../../cloud/agents/agents-model'
import { formatBytes, formatDateTime, formatNumber } from '../../format'
import { DangerButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { OpenList } from '../database/DatabaseComparison'
import { Again } from '../database/DatabaseImports'
import { ImportedFile } from '../database/ImportedFile'
import { importIsWorking } from '../database/model'
import { OffNotice } from '../database/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { designPath, uploadedCodePath, uploadedFilePath, type ImportedFilePlace } from '../paths'
import { projectAllows } from '../permissions'
import { comparedVersions, LEFT_OUT_KEYS, readyVersions, uploadProblem } from './model'
import { DeleteUploadDialog, formatDay, PendingCode, UploadCode } from './parts'

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  importId: string
  client: SpecsClient
}

const SECTION = `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`
const SELECT = 'h-9 max-w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export default function UploadedCodePage({ projectKey, importId, client = platform }: { projectKey: string; importId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Loader org={org} project={project} importId={importId} client={client} />} />
}

function Loader({ org, project, importId, client }: PageProps) {
  const { t } = useTranslation()
  const search = new URLSearchParams(useShellSearch())
  const read = useCallback(() => client.call('specs.codeImports.get', { params: { orgId: org.orgId, importId } }), [client, importId, org.orgId])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const problem = state.status === 'error' ? uploadProblem(state.error) : null
  if (problem?.gone) return <NotFoundPage />
  // code of another project, and an imported database, has its own address
  if (state.status === 'ready' && (state.value.projectId !== project.id || state.value.kind !== 'archive')) return <NotFoundPage />
  const file = search.get('file')
  const sha = (name: string) => {
    const value = search.get(name)
    return value && /^[0-9a-f]{7,40}$/.test(value) ? value : null
  }
  const number = (name: string) => {
    const value = Number(search.get(name))
    return Number.isInteger(value) && value > 0 ? value : null
  }
  const [commit, before] = [sha('commit'), sha('before')]
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={state.status === 'ready' ? <span {...nameProps(state.value.name, 100)} /> : t('specs.uploads.title')}>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.uploads.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && importIsWorking(state.value) && <Again run={() => void reload(true)} />}
      {state.status === 'ready' && (file
        ? <ImportedFile key={`${file}@${before}..${commit}`} orgId={org.orgId} projectId={project.id} item={state.value} links={{ page: uploadedCodePath(org.slug, project.key, importId), back: t('specs.uploads.back'), file: (path, at) => uploadedFilePath(org.slug, project.key, importId, path, at) }} path={file} commit={commit} before={before} client={client} />
        : <CodeView org={org} project={project} item={state.value} asked={{ version: number('version'), from: number('from'), to: number('to') }} client={client} onChanged={() => void reload(true)} />)}
    </ProjectFrame>
  )
}

function CodeView({ org, project, item, asked, client, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; item: CodeImportDetail; asked: { version: number | null; from: number | null; to: number | null }; client: SpecsClient; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const on = useFlag('specs.code_uploads', org.orgId)
  const [deleting, setDeleting] = useState(false)
  const [sending, setSending] = useState(false)
  const mayManage = projectAllows(project, 'repositories.manage')
  const mayTake = on && item.current !== null && item.fullName !== null && canCreateWorkspace(org.role) && projectAllows(project, 'document.edit')
  const ready = readyVersions(item.versions)
  const shown = ready.find((v) => v.number === asked.version) ?? ready[0]
  const compared = comparedVersions(ready, asked)
  const go = (show: Parameters<typeof uploadedCodePath>[3]) => navigateShell(uploadedCodePath(org.slug, project.key, item.id, show), { replace: true })
  const link = (path: string, at?: ImportedFilePlace) => (
    <ShellLink href={uploadedFilePath(org.slug, project.key, item.id, path, at)} className="font-mono font-medium text-accent underline underline-offset-4 wrap-anywhere"><bdi>{path}</bdi></ShellLink>
  )
  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6" data-upload-page={item.id}>
      <section aria-labelledby={`${id}-about`} className={SECTION}>
        <h2 id={`${id}-about`} className="text-label-lg font-semibold">{t('specs.uploads.about')}</h2>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.uploads.readOnly')}</p>
        {item.fullName && <p className="text-label-sm wrap-anywhere">{t('specs.uploads.namedAs')} <code className="font-mono" data-upload-full-name="">{item.fullName}</code></p>}
        {!on && <OffNotice>{t('specs.uploads.off')}</OffNotice>}
        <PendingCode item={item} sending={sending} />
        <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden">
          {mayManage && on && <UploadCode to={{ orgId: org.orgId, importId: item.id }} item={item} client={client} label={t(item.current ? 'specs.uploads.next' : 'specs.uploads.again')} waiting={item.latest?.state === 'processing'} onSending={(importId) => setSending(importId !== null)} onChanged={onChanged} />}
          {mayTake && <ShellLink href={newWorkspacePath(org.slug, { repository: item.fullName! })} className={SECONDARY_BUTTON_CLASS} data-upload-workspace="">{t('specs.uploads.workspace')}</ShellLink>}
          {mayManage && <DangerButton onClick={() => setDeleting(true)} data-upload-delete="">{t('specs.uploads.delete.confirm')}</DangerButton>}
        </div>
      </section>
      {compared && (
        <section aria-labelledby={`${id}-changes`} className={SECTION}>
          <h2 id={`${id}-changes`} className="text-label-lg font-semibold">{t('specs.uploads.changes.title')}</h2>
          <div className="flex min-w-0 flex-wrap gap-x-6 gap-y-2">
            <VersionSelect label={t('specs.uploads.changes.from')} versions={ready.filter((v) => v !== compared.to)} value={compared.from} name="from" onPick={(from) => go({ from, to: compared.to.number, ...(asked.version ? { version: asked.version } : {}) })} />
            <VersionSelect label={t('specs.uploads.changes.to')} versions={ready.filter((v) => v !== compared.from)} value={compared.to} name="to" onPick={(to) => go({ from: compared.from.number, to, ...(asked.version ? { version: asked.version } : {}) })} />
          </div>
          <Changes key={`${compared.from.number}..${compared.to.number}`} orgId={org.orgId} projectId={project.id} importId={item.id} from={compared.from} to={compared.to} link={link} client={client} />
        </section>
      )}
      {shown && (
        <section aria-labelledby={`${id}-version`} className={SECTION}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <h2 id={`${id}-version`} className="text-label-lg font-semibold">{t('specs.uploads.version', { version: formatNumber(shown.number) })}</h2>
            {ready.length > 1 && <VersionSelect label={t('specs.uploads.chooseVersion')} versions={ready} value={shown} name="version" onPick={(version) => go({ version, ...(asked.from && asked.to ? { from: asked.from, to: asked.to } : {}) })} />}
          </div>
          <VersionDetails key={shown.number} orgId={org.orgId} projectId={project.id} importId={item.id} number={shown.number} link={link} client={client} />
        </section>
      )}
      {deleting && <DeleteUploadDialog orgId={org.orgId} item={item} client={client} onClose={() => setDeleting(false)} onDeleted={() => navigateShell(designPath(org.slug, project.key), { replace: true })} />}
    </div>
  )
}

function VersionSelect({ label, versions, value, name, onPick }: { label: string; versions: readonly CodeImportVersion[]; value: CodeImportVersion; name: string; onPick(number: number): void }) {
  const { t } = useTranslation()
  return (
    <label className="flex max-w-full min-w-0 flex-wrap items-center gap-2 text-label-sm">
      {label}
      <select value={value.number} onChange={(event) => onPick(Number(event.target.value))} className={SELECT} data-upload-select={name}>
        {versions.map((v) => <option key={v.number} value={v.number}>{t('specs.uploads.versionOption', { version: formatNumber(v.number), name: v.named ?? v.fileName, day: v.dated ? formatDay(v.dated) : '' })}</option>)}
      </select>
    </label>
  )
}

type LinkTo = (path: string, at?: ImportedFilePlace) => ReactNode

function Paths({ name, title, list, open, row }: { name: string; title: string; list: { total: number; items: readonly string[] }; open?: boolean; row(path: string): ReactNode }) {
  return <OpenList name={name} title={title} total={list.total} items={list.items} open={open} row={(path) => <li key={path} className="min-w-0 p-3 text-label-sm wrap-anywhere">{row(path)}</li>} />
}

/** The files that differ between two versions. A changed one opens as its changed lines, one that went as it was. */
function Changes({ orgId, projectId, importId, from, to, link, client }: { orgId: string; projectId: string; importId: string; from: CodeImportVersion; to: CodeImportVersion; link: LinkTo; client: SpecsClient }) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.codeImports.changes', { params: { orgId, importId }, query: { from: from.number, to: to.number } }), [client, from.number, importId, orgId, to.number])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  if (state.status === 'loading') return <SkeletonRows rows={3} label={t('specs.uploads.changes.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={uploadProblem(state.error)} onRetry={() => void reload(false)} />
  const { added, changed, removed } = state.value.files
  const total = added.total + changed.total + removed.total
  const commit = to.code!.commitSha
  return (
    <div className="flex min-w-0 flex-col gap-3" data-upload-changes={`${added.total}/${changed.total}/${removed.total}`}>
      {total === 0 && <p className="text-label-sm">{t('specs.uploads.changes.none')}</p>}
      <Paths name="changed" title={t('specs.uploads.changes.changed', { total: formatNumber(changed.total) })} list={changed} open row={(path) => link(path, { commit, before: from.code!.commitSha })} />
      <Paths name="added" title={t('specs.uploads.changes.added', { total: formatNumber(added.total) })} list={added} open row={(path) => link(path, { commit })} />
      <Paths name="removed" title={t('specs.uploads.changes.removed', { total: formatNumber(removed.total) })} list={removed} open row={(path) => link(path, { commit: from.code!.commitSha })} />
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-label-sm text-foreground/70">{label}</dt>
      <dd className="text-label-sm font-medium wrap-anywhere">{children}</dd>
    </div>
  )
}

/** What one version is, and what of its archive is not in it. The first one lists its files; what a later one brought is under what changed. */
function VersionDetails({ orgId, projectId, importId, number, link, client }: { orgId: string; projectId: string; importId: string; number: number; link: LinkTo; client: SpecsClient }) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.codeImports.version', { params: { orgId, importId, number } }), [client, importId, number, orgId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  if (state.status === 'loading') return <SkeletonRows rows={3} label={t('specs.uploads.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={uploadProblem(state.error)} onRetry={() => void reload(false)} />
  const v = state.value
  if (!v.code) return null
  return (
    <div className="flex min-w-0 flex-col gap-4" data-upload-details={v.number}>
      <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-2">
        <Fact label={t('specs.uploads.fact.named')}>{v.named}</Fact>
        {v.dated && <Fact label={t('specs.uploads.fact.dated')}>{formatDay(v.dated)}</Fact>}
        <Fact label={t('specs.uploads.fact.files')}>{t('specs.uploads.fact.filesValue', { count: v.code.files, files: formatNumber(v.code.files), size: formatBytes(v.code.bytes) })}</Fact>
        <Fact label={t('specs.uploads.fact.uploaded')}>{v.createdByName ? t('specs.uploads.fact.uploadedBy', { when: formatDateTime(v.code.at), name: v.createdByName }) : formatDateTime(v.code.at)}</Fact>
        <Fact label={t('specs.uploads.fact.file')}>{v.fileName}</Fact>
        <Fact label={t('specs.uploads.fact.tag')}><code className="font-mono" data-upload-tag="">{v.code.tag}</code></Fact>
      </dl>
      {v.code.folder && <p className="text-label-sm wrap-anywhere">{t('specs.uploads.folder')} <bdi className="font-mono" data-upload-folder="">{v.code.folder}</bdi></p>}
      <OpenList
        name="left-out"
        title={t('specs.uploads.leftOut.title', { total: formatNumber(v.leftOutFiles.total) })}
        note={t('specs.uploads.leftOut.note')}
        total={v.leftOutFiles.total}
        items={v.leftOutFiles.items}
        open
        row={(f) => <li key={f.path} className="flex min-w-0 flex-wrap gap-x-2 p-3 text-label-sm wrap-anywhere"><bdi className="min-w-0 font-mono">{f.path}</bdi> <span className="text-foreground/70">{t(LEFT_OUT_KEYS[f.reason])}</span></li>}
      />
      {v.number === 1 && <Paths name="files" title={t('specs.uploads.files', { total: formatNumber(v.changedFiles.added.total) })} list={v.changedFiles.added} row={(path) => link(path, { commit: v.code!.commitSha })} />}
    </div>
  )
}
