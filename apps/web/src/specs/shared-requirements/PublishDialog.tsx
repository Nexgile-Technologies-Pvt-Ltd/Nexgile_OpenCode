/**
 * SGN-6: **For other projects**, on a requirements document: a requirement is shared, or gets its next version. The person
 * sees the text that others will read, or what is new in it, and is told who reads it from then on: also people who cannot
 * open this project. The same dialog publishes the next version from the page of the requirement.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SHARED_REQUIREMENT_LIMITS as L, type SharedRequirement, type SharedRequirements } from '@nexgile/platform-client'
import type { RequirementText } from '@nexgile/spec-model/shared-requirements'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { describedBy, Field } from '../parity/parts'
import { sharedRequirementsPath } from '../paths'
import { isDraftBehind, PROBLEM_KEYS, sharedAt, sharedProblem, type requirementsIn, type SharedProblem } from './model'
import { SharedText, TextChanges } from './parts'

interface Params {
  orgId: string
  projectId: string
}

/** What is new, for the projects that use it. */
export function NoteField({ value, busy, label, hint, onChange }: { value: string; busy: boolean; label: string; hint: string; onChange(value: string): void }) {
  const { t } = useTranslation()
  const id = `${useId()}-note`
  const used = [...value.trim()].length
  const fault = used > L.noteChars ? t('specs.shared.different.tooLong', { used, max: L.noteChars }) : null
  return (
    <Field id={id} label={label} hint={hint} fault={fault}>
      <textarea id={id} rows={2} dir="auto" value={value} disabled={busy} maxLength={L.noteChars + 100} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, true, fault !== null)} onChange={(event) => onChange(event.target.value)} className={`${SPECS_FIELD} h-auto py-2`} data-shared-note-field="" />
    </Field>
  )
}

/** Publishes one version at a time; `stale`: what was read before is not what is there. */
export function usePublish(client: SpecsClient, params: Params, onPublished: (made: SharedRequirement) => void, onStale: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SharedProblem | null>(null)
  const running = useRef(false)
  async function publish(body: { documentId: string; requirementId: string; note: string; digest: string | null }) {
    if (running.current || [...body.note.trim()].length > L.noteChars) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { note, digest, ...of } = body
      onPublished(await client.call('specs.shared.publish', { params, body: { ...of, ...(note.trim() ? { note: note.trim() } : {}), ...(digest ? { digest } : {}) } }))
    } catch (error) {
      const found = sharedProblem(error)
      setProblem(found)
      if (found.stale) onStale()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, publish, clear: () => setProblem(null) }
}

/** The next version of a requirement that is shared already: what is new in it, and a note for the projects that use it. */
export function VersionDialog({ item, client = platform, params, onClose, onPublished, onStale }: { item: SharedRequirement; client?: SpecsClient; params: Params; onClose(): void; onPublished(made: SharedRequirement): void; onStale(): void }) {
  const { t } = useTranslation()
  const [note, setNote] = useState('')
  const { busy, problem, publish } = usePublish(client, params, onPublished, onStale)
  return (
    <SettingsDialog
      name="shared-next-version"
      title={t('specs.shared.publish.nextTitle', { version: item.version + 1 })}
      description={<p className="wrap-anywhere">{t('specs.shared.publish.nextText', { count: item.counts.places })}</p>}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void publish({ documentId: item.documentId!, requirementId: item.anchor, note, digest: item.draft.digest })}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-shared-publish="">{t(busy ? 'specs.shared.publish.busy' : 'specs.shared.publish.next', { version: item.version + 1 })}</PrimaryButton>
        </>
      }
    >
      <TextChanges changes={item.draft.changes} />
      <NoteField value={note} busy={busy} onChange={setNote} label={t('specs.shared.publish.note')} hint={t('specs.shared.publish.noteHint')} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** How often the list is read again while it does not know the last words of the document, and how long to wait between. */
const BEHIND = { reads: 20, waitMs: 1_000 }

export interface PublishDialogProps extends Params {
  orgSlug: string
  projectKey: string
  documentId: string
  /** The requirements of the document as it is on the screen, and the one the caret is in. */
  document: ReturnType<typeof requirementsIn>
  onClose(): void
  client?: SpecsClient
}

export default function PublishDialog({ orgId, projectId, orgSlug, projectKey, documentId, document: open, onClose, client = platform }: PublishDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [list, setList] = useState<SharedRequirements | null>(null)
  const [loadProblem, setLoadProblem] = useState<SharedProblem | null>(null)
  const [chosen, setChosen] = useState(open.at ?? '')
  const [isTouched, setIsTouched] = useState(false)
  const [note, setNote] = useState('')
  const [made, setMade] = useState<SharedRequirement | null>(null)
  const [reads, setReads] = useState(0)
  const load = useCallback(async () => {
    setLoadProblem(null)
    try {
      setList(await client.call('specs.shared.list', { params: { orgId, projectId } }))
    } catch (error) {
      setLoadProblem(sharedProblem(error))
    }
  }, [client, orgId, projectId])
  useEffect(() => void load(), [load])
  const { busy, problem, publish, clear } = usePublish(client, { orgId, projectId }, setMade, () => void load())

  const text: RequirementText | null = open.items.find((r) => r.id === chosen) ?? null
  const there = list && text ? sharedAt(list.items, documentId, text.id) : null
  const unfit = text ? open.problem(text.id) : null
  // what was typed a moment ago is not in the list yet: read it again; a text that never becomes the same is not waited for
  const isBehind = there !== null && text !== null && reads < BEHIND.reads && isDraftBehind(there, text)
  useEffect(() => {
    if (!isBehind) return
    const timer = setTimeout(() => void load().then(() => setReads((n) => n + 1)), BEHIND.waitMs)
    return () => clearTimeout(timer)
  }, [isBehind, reads, load])
  const isSame = there !== null && there.withdrawn === null && !isBehind && there.draft.state === 'same'
  const fault = unfit ? t(PROBLEM_KEYS[unfit]) : isTouched && !text ? t('specs.shared.publish.missing') : null
  const link = (sharedId: string, words: ReactNode) => <ShellLink href={sharedRequirementsPath(orgSlug, projectKey, sharedId)} className="rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-shared-page="">{words}</ShellLink>

  if (made)
    return (
      <SettingsDialog key="made" name="share-requirement" title={t('specs.shared.publish.madeTitle')} onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit" autoFocus data-shared-close="">{t('specs.shared.publish.close')}</PrimaryButton>}>
        <p role="status" className="text-label-sm wrap-anywhere" data-shared-made={made.version}>{t(made.version === 1 ? 'specs.shared.publish.made' : 'specs.shared.publish.madeNext', { name: t('specs.shared.name', { id: made.requirementId, title: made.title }), version: made.version })}</p>
        <p className="text-label-sm">{link(made.id, t('specs.shared.publish.where'))}</p>
      </SettingsDialog>
    )
  return (
    <SettingsDialog
      key="choose"
      name="share-requirement"
      title={t('specs.shared.publish.title')}
      description={<p>{t('specs.shared.publish.intro')}</p>}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setIsTouched(true)
        if (!text || unfit) return document.getElementById(`${id}-which`)?.focus()
        if (list && !isSame && !isBehind) void publish({ documentId, requirementId: text.id, note: there ? note : '', digest: there?.withdrawn === null ? there.draft.digest : null })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !list || isSame || isBehind} aria-disabled={busy || !list || isSame || isBehind} data-shared-publish="">
            {t(busy ? 'specs.shared.publish.busy' : there ? 'specs.shared.publish.next' : 'specs.shared.publish.confirm', { version: (there?.version ?? 0) + 1 })}
          </PrimaryButton>
        </>
      }
    >
      {open.items.length === 0 && <Notice tone="info">{t('specs.shared.publish.noRequirements')}</Notice>}
      <Field id={`${id}-which`} label={t('specs.shared.publish.which')} fault={fault}>
        <select
          id={`${id}-which`}
          autoFocus
          className={SPECS_FIELD}
          value={text ? chosen : ''}
          disabled={busy || open.items.length === 0}
          aria-invalid={fault ? true : undefined}
          aria-describedby={describedBy(`${id}-which`, false, fault !== null)}
          onChange={(event) => {
            setChosen(event.target.value)
            clear()
          }}
          data-shared-which=""
        >
          <option value="">{t('specs.shared.publish.choose')}</option>
          {open.items.map((r) => <option key={r.id} value={r.id}>{t('specs.shared.name', { id: r.id, title: r.title })}</option>)}
        </select>
      </Field>
      <SpecsProblemNotice problem={loadProblem} onRetry={() => void load()} />
      {!list && !loadProblem && <SkeletonRows rows={2} label={t('specs.shared.loading')} />}
      {list && text && !unfit && (
        <>
          {there?.withdrawn ? (
            <Notice tone="info">{t('specs.shared.publish.again', { version: there.version + 1 })}</Notice>
          ) : isBehind ? (
            <Notice tone="info">{t('specs.shared.publish.behind')}</Notice>
          ) : isSame ? (
            <Notice tone="info">{t('specs.shared.publish.same', { version: there.version })} {link(there.id, t('specs.shared.publish.where'))}</Notice>
          ) : there ? (
            <p className="text-label-sm">{t('specs.shared.publish.nextText', { count: there.counts.places })}</p>
          ) : null}
          {there && !there.withdrawn && !isBehind && there.draft.changes.length > 0 ? <TextChanges changes={there.draft.changes} /> : <SharedText markdown={text.markdown} label={t('specs.shared.insert.text')} />}
          {there && !isSame && <NoteField value={note} busy={busy} onChange={setNote} label={t('specs.shared.publish.note')} hint={t('specs.shared.publish.noteHint')} />}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
