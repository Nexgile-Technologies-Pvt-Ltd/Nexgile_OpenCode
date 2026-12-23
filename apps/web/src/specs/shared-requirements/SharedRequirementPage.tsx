/**
 * SGN-6: one requirement that a project shares, `/o/:orgSlug/specs/:projectKey/shared-requirements/:sharedId`: **Where used**
 * with how each place stands ("8 taken over, 3 open, 1 different on purpose"), the text of the last version and all
 * versions. Projects that the reader may not open are counted, never named. Who manages the project publishes the next
 * version once the document says something else, and withdraws it.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SharedRequirement, SharedRequirementDetail, SharedUse, SharedVersion, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { KeyBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { placeHref, sharedRequirementsPath, specPath } from '../paths'
import { countWords, PROBLEM_KEYS, sharedProblem } from './model'
import { SharedText, TextChanges, UseState } from './parts'
import { NoteField, VersionDialog } from './PublishDialog'
import { DraftBadge, useSharedRead } from './SharedRequirementsPage'

const LINK = 'rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const HEAD = 'border-b border-border px-4 py-3 text-lg font-semibold tracking-tight sm:px-5'

function UseRow({ use, orgSlug }: { use: SharedUse; orgSlug: string }) {
  const { t } = useTranslation()
  const title = use.specTitle ?? t('specs.shared.uses.document')
  const words = t('specs.shared.uses.place', { spec: title, id: use.anchor, title: use.title })
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-3 text-label-sm sm:px-5" data-shared-use={use.project.key}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <KeyBadge projectKey={use.project.key} />
        <span className="min-w-0 font-medium wrap-anywhere" dir="auto">{use.project.name}</span>
        <UseState state={use.state} />
      </div>
      {use.specSlug ? <ShellLink href={placeHref(specPath(orgSlug, use.project.key, use.specSlug, 'requirements'), use.anchor)} className={`${LINK} w-fit min-w-0 wrap-anywhere`}><span dir="auto">{words}</span></ShellLink> : <span className="wrap-anywhere" dir="auto">{words}</span>}
      <p className="text-foreground/70">
        {t('specs.shared.uses.version', { version: use.version })}
        {use.suggested && ` ${t('specs.shared.uses.suggested')}`}
      </p>
      {use.different && (
        <p className="wrap-anywhere" data-shared-different="">
          {t(use.state === 'different' ? 'specs.shared.source.different' : 'specs.shared.source.wasDifferent', { reason: use.different.reason, name: use.different.by ?? t('specs.members.unnamed'), date: formatDate(use.different.at) })}
        </p>
      )}
    </li>
  )
}

/** The places that use it: those that nobody decided on first, as the server lists them. */
export function WhereUsed({ value, orgSlug }: { value: SharedRequirementDetail; orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { counts, withdrawn } = value.requirement
  const words = countWords(counts, withdrawn !== null)
  const unlisted = counts.places - value.uses.length - value.hidden.places
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-shared-uses={counts.places}>
      <h3 id={id} className={HEAD}>{t('specs.shared.uses.title')}</h3>
      <p className="px-4 py-3 text-label font-medium sm:px-5" data-shared-counts={`${counts.takenOver}/${counts.open}/${counts.different}/${counts.kept}`}>{t(words.key, words.values)}</p>
      {value.uses.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
          {value.uses.map((use) => <UseRow key={`${use.documentId}/${use.anchor}/${use.version}`} use={use} orgSlug={orgSlug} />)}
        </ul>
      )}
      {unlisted > 0 && <p className="border-t border-border px-4 py-3 text-label-sm text-foreground/70 sm:px-5">{t('specs.shared.uses.more', { count: unlisted, formatted: formatNumber(unlisted) })}</p>}
      {value.hidden.places > 0 && <p className="border-t border-border px-4 py-3 text-label-sm text-foreground/70 sm:px-5" data-shared-hidden={value.hidden.projects}>{t('specs.shared.uses.hidden', { count: value.hidden.projects, formatted: formatNumber(value.hidden.projects) })}</p>}
    </section>
  )
}

function VersionRow({ version }: { version: SharedVersion }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-3 text-label-sm sm:px-5" data-shared-version={version.version}>
      <p className="wrap-anywhere"><span className="font-medium">{t('specs.shared.versions.name', { version: version.version })}</span> <span className="text-foreground/70">{t(version.publishedBy?.name ? 'specs.shared.versions.by' : 'specs.shared.versions.on', { name: version.publishedBy?.name ?? '', date: formatDate(version.publishedAt) })}</span></p>
      {version.note && <p className="wrap-anywhere" dir="auto">{version.note}</p>}
      <TextChanges changes={version.changes} />
    </li>
  )
}

/** What the document says beside the last version, and what follows from it. */
export function DraftState({ item, mayPublish, onPublish }: { item: SharedRequirement; mayPublish: boolean; onPublish(): void }) {
  const { t } = useTranslation()
  const { state, problem, changes } = item.draft
  if (state === 'same' || (item.withdrawn && state !== 'changed')) return null
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:px-5`} aria-label={t('specs.shared.draft.title')} data-shared-draft-state={state}>
      {item.withdrawn ? <p>{t('specs.shared.draft.withdrawn')}</p> : <p>{t(state === 'changed' ? 'specs.shared.draft.changedText' : state === 'gone' ? 'specs.shared.draft.goneText' : 'specs.shared.draft.unfitText', { version: item.version + 1 })}{problem && ` ${t(PROBLEM_KEYS[problem])}`}</p>}
      <TextChanges changes={changes} />
      {state === 'changed' && mayPublish && <PrimaryButton className="w-fit" onClick={onPublish} data-shared-next="">{t('specs.shared.publish.next', { version: item.version + 1 })}</PrimaryButton>}
    </section>
  )
}

export function WithdrawDialog({ item, onClose, onWithdraw }: { item: SharedRequirement; onClose(): void; onWithdraw(note: string): Promise<void> }) {
  const { t } = useTranslation()
  const [note, setNote] = useState('')
  return (
    <ConfirmDialog
      name="shared-withdraw"
      title={t('specs.shared.withdraw.title')}
      description={
        <>
          <p className="wrap-anywhere" dir="auto">{t('specs.shared.name', { id: item.requirementId, title: item.title })}</p>
          <p>{t('specs.shared.withdraw.text', { count: item.counts.places })}</p>
        </>
      }
      confirmLabel={t('specs.shared.withdraw.action')}
      busyLabel={t('specs.shared.withdraw.busy')}
      danger
      describe={sharedProblem}
      onClose={onClose}
      onConfirm={() => onWithdraw(note.trim())}
    >
      <NoteField value={note} busy={false} onChange={setNote} label={t('specs.shared.withdraw.note')} hint={t('specs.shared.publish.noteHint')} />
    </ConfirmDialog>
  )
}

function OneOf({ org, project, sharedId, client }: { org: CurrentOrg; project: SpecProjectDetail; sharedId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { orgId } = org
  const params = { orgId, projectId: project.id }
  const { state, load } = useSharedRead(orgId, project.id, useCallback(() => client.call('specs.shared.get', { params: { orgId, projectId: project.id, sharedId } }), [client, orgId, project.id, sharedId]))
  const [dialog, setDialog] = useState<'publish' | 'withdraw' | null>(null)
  const [said, setSaid] = useState<{ text: string } | null>(null)
  const saidLine = useRef<HTMLParagraphElement>(null)
  // an effect, because a dialog that is still open keeps the focus from the page behind it
  useEffect(() => {
    if (said) saidLine.current?.focus()
  }, [said])
  const value = state.status === 'ready' ? state.value : null
  const item = value?.requirement
  const done = (text: string) => {
    setDialog(null)
    setSaid({ text })
    void load()
  }
  const title = item ? t('specs.shared.name', { id: item.requirementId, title: item.title }) : t('specs.shared.title')
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={title}>
      <nav aria-label={t('specs.shared.backLabel')}>
        <ShellLink href={sharedRequirementsPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.shared.back')}</ShellLink>
      </nav>
      <section className="flex min-w-0 flex-col gap-4" aria-label={title} data-shared-one={state.status}>
        <div role="status" className="empty:hidden">
          {said && <p ref={saidLine} tabIndex={-1} className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-shared-said="">{said.text}</p>}
        </div>
        {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.shared.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={sharedProblem(state.error)} onRetry={() => void load()} />}
        {value && item && (
          <>
            {!value.enabled && <Notice tone="info">{t('specs.shared.off')}</Notice>}
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1 text-label-sm">
                <p className="wrap-anywhere">{t(item.publishedBy?.name ? 'specs.shared.publishedBy' : 'specs.shared.version', { version: item.version, date: formatDate(item.publishedAt), name: item.publishedBy?.name ?? '' })}</p>
                {item.specSlug && item.draft.state !== 'gone' && <p><ShellLink href={placeHref(specPath(org.slug, project.key, item.specSlug, 'requirements'), item.anchor)} className={`${LINK} wrap-anywhere`} data-shared-document="">{t('specs.shared.openDocument', { spec: item.specTitle ?? '' })}</ShellLink></p>}
                <DraftBadge item={item} />
              </div>
              {value.mayPublish && !item.withdrawn && <SecondaryButton onClick={() => setDialog('withdraw')} data-shared-withdraw="">{t('specs.shared.withdraw.action')}</SecondaryButton>}
            </div>
            {item.withdrawn && (
              <Notice tone="info">
                {t(item.withdrawn.by?.name ? 'specs.shared.withdrawn.by' : 'specs.shared.withdrawn.on', { date: formatDate(item.withdrawn.at), name: item.withdrawn.by?.name ?? '' })}
                {item.withdrawn.note && <> <span dir="auto">{t('specs.shared.source.note', { note: item.withdrawn.note })}</span></>}
              </Notice>
            )}
            <DraftState item={item} mayPublish={value.mayPublish} onPublish={() => setDialog('publish')} />
            <WhereUsed value={value} orgSlug={org.slug} />
            <section className="flex min-w-0 flex-col gap-2" aria-label={t('specs.shared.text', { version: item.version })}>
              <h3 className="text-lg font-semibold tracking-tight">{t('specs.shared.text', { version: item.version })}</h3>
              <SharedText markdown={value.text} label={t('specs.shared.text', { version: item.version })} />
            </section>
            <section className={`${SPECS_PANEL} flex min-w-0 flex-col`} aria-label={t('specs.shared.versions.title')}>
              <h3 className={HEAD}>{t('specs.shared.versions.title')}</h3>
              <ul className="flex min-w-0 flex-col divide-y divide-border">{value.versions.map((v) => <VersionRow key={v.version} version={v} />)}</ul>
              {item.version > value.versions.length && <p className="px-4 py-3 text-label-sm text-foreground/70 sm:px-5">{t('specs.shared.versions.more', { count: item.version - value.versions.length, formatted: formatNumber(item.version - value.versions.length) })}</p>}
            </section>
          </>
        )}
      </section>
      {dialog === 'publish' && item && <VersionDialog item={item} client={client} params={params} onClose={() => setDialog(null)} onStale={() => void load()} onPublished={(made) => done(t('specs.shared.done.published', { version: made.version, count: made.counts.places }))} />}
      {dialog === 'withdraw' && item && (
        <WithdrawDialog
          item={item}
          onClose={() => setDialog(null)}
          onWithdraw={async (note) => {
            const made = await client.call('specs.shared.withdraw', { params: { ...params, sharedId }, body: note ? { note } : {} })
            done(t('specs.shared.done.withdrawn', { count: made.counts.places }))
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function SharedRequirementPage({ projectKey, sharedId, client = platform }: { projectKey: string; sharedId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <OneOf key={`${org.orgId}:${project.id}:${sharedId}`} org={org} project={project} sharedId={sharedId} client={client} />} />
}
