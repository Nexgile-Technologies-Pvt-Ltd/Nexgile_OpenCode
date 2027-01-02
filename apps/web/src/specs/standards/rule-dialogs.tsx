/**
 * The dialogs of the Standards page (DSI-2): mark a knowledge file as Standards, give a file's rules another owner, and
 * change one rule (must or should, the kinds of project it is for, an owner of its own). A rule's words are its file's.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile, PlatformClient, StandardRule, Standards, StandardsFile } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { mergeLists } from '../../settings/keep-edits'
import { saveSettings } from '../../settings/merge-settings'
import { PersonPicker, type PeopleLoad } from '../components/PersonPicker'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { personLabel } from '../org-people'
import { orgKnowledgePath } from '../paths'
import { LEVEL_KEYS, ownerWords, standardsProblem, type StandardsProblem } from './model'
import { RuleLine } from './parts'
import { compareNames } from '../by-name'

type Client = Pick<PlatformClient, 'call'>

/** The most of the organisation's files the picker reads (its own list is searched on the Knowledge page). */
const FILE_PAGES = 10

export async function loadKnowledgeFiles(client: Client, orgId: string): Promise<KnowledgeFile[]> {
  const files: KnowledgeFile[] = []
  let cursor: string | undefined
  for (let page = 0; page < FILE_PAGES; page++) {
    const answer = await client.call('specs.knowledge.org.list', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    files.push(...answer.items)
    if (!answer.nextCursor) break
    cursor = answer.nextCursor
  }
  return files.sort((a, b) => compareNames(a.name, b.name))
}

function useSaving(run: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StandardsProblem | null>(null)
  const running = useRef(false)
  const save = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await run()
    } catch (error) {
      setProblem(standardsProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }
  return { busy, problem, save }
}

export function AddStandardsDialog({ client, orgId, orgSlug, marked, onAdded, onClose }: { client: Client; orgId: string; orgSlug: string; marked: readonly string[]; onAdded(value: Standards): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [files, setFiles] = useState<{ status: 'loading' } | { status: 'ready'; value: KnowledgeFile[] } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [fileId, setFileId] = useState('')
  const { busy, problem, save } = useSaving(async () => onAdded(await client.call('specs.standards.add', { params: { orgId }, body: { fileId } })))

  useEffect(() => {
    let live = true
    loadKnowledgeFiles(client, orgId).then(
      (value) => live && setFiles({ status: 'ready', value }),
      (error) => live && setFiles({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId])

  const offered = files.status === 'ready' ? files.value.filter((f) => !marked.includes(f.id)) : []
  return (
    <SettingsDialog
      name="add-standards"
      wide
      busy={busy}
      title={t('specs.standards.file.add')}
      description={<p>{t('specs.standards.file.addIntro')}</p>}
      onClose={onClose}
      onSubmit={() => {
        if (fileId) void save()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !fileId} aria-disabled={busy || !fileId} data-standards-add-confirm="">{busy ? t('specs.standards.decide.saving') : t('specs.standards.file.addConfirm')}</PrimaryButton>
        </>
      }
    >
      {files.status === 'loading' && <SkeletonRows rows={1} label={t('specs.standards.loading')} />}
      {files.status === 'error' && <SpecsProblemNotice problem={standardsProblem(files.error)} />}
      {files.status === 'ready' && offered.length === 0 && (
        <p className="text-label-sm" data-standards-no-files="">
          {t('specs.standards.file.noFiles')} <ShellLink href={orgKnowledgePath(orgSlug)} className="underline underline-offset-2">{t('specs.standards.file.openKnowledge')}</ShellLink>
        </p>
      )}
      {offered.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-file`} className="text-label-sm font-medium">{t('specs.standards.file.pick')}</label>
          <select id={`${id}-file`} value={fileId} disabled={busy} onChange={(event) => setFileId(event.target.value)} className={SPECS_FIELD} data-standards-file-pick="">
            <option value="">{t('specs.standards.file.pickNone')}</option>
            {offered.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

const NOBODY: ReadonlySet<string> = new Set()

export function OwnerDialog({ client, orgId, file, people, onSaved, onClose }: { client: Client; orgId: string; file: StandardsFile; people: PeopleLoad; onSaved(value: Standards): void; onClose(): void }) {
  const { t } = useTranslation()
  const exclude = useMemo(() => new Set(file.owner ? [file.owner.userId] : []), [file.owner])
  const chosen = useRef('')
  const { busy, problem, save } = useSaving(async () => onSaved(await client.call('specs.standards.update', { params: { orgId, standardId: file.id }, body: { ownerId: chosen.current } })))
  return (
    <SettingsDialog
      name="standards-owner"
      wide
      busy={busy}
      title={t('specs.standards.file.ownerTitle', { name: file.name })}
      description={<p>{t('specs.standards.file.ownerIntro')}</p>}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>}
    >
      <PersonPicker
        people={people}
        exclude={exclude}
        busy={busy}
        label={t('specs.standards.file.newOwner')}
        addLabel={t('specs.standards.save')}
        onAdd={async (person) => {
          chosen.current = person.userId
          await save()
          return false
        }}
      />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function RuleDialog({ client, orgId, rule, allKinds, people, onSaved, onClose }: { client: Client; orgId: string; rule: StandardRule; allKinds: readonly string[]; people: PeopleLoad; onSaved(value: Standards): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [level, setLevel] = useState(rule.level)
  const [kinds, setKinds] = useState<readonly string[]>(rule.kinds)
  const before = rule.ownOwner ? rule.owner : null
  const [owner, setOwner] = useState<{ userId: string; name: string } | null>(before ? { userId: before.userId, name: ownerWords(before, t) } : null)
  const kindsChanged = kinds.length !== rule.kinds.length || kinds.some((k) => !rule.kinds.includes(k))
  const ownerChanged = (owner?.userId ?? null) !== (before?.userId ?? null)
  const same = level === rule.level && !kindsChanged && !ownerChanged
  const { busy, problem, save } = useSaving(async () =>
    onSaved(
      await saveSettings({ kinds: [...kinds] }, { kinds: [...rule.kinds] }, (next, expected) =>
        client.call('specs.standards.updateRule', {
          params: { orgId, ruleId: rule.id },
          body: { ...(level === rule.level ? {} : { level }), ...(kindsChanged ? { ...next, expected } : {}), ...(ownerChanged ? { ownerId: owner?.userId ?? null } : {}) },
        }),
        // no kind at all means every project: nothing is put together with that
        (mine, base, theirs) => (mine.kinds.length === 0 || theirs.kinds.length === 0 ? mine : { kinds: mergeLists(mine.kinds, base.kinds, theirs.kinds) }),
      ),
    ),
  )
  return (
    <SettingsDialog
      name="standards-rule"
      wide
      busy={busy}
      title={t('specs.standards.rule.changeTitle', { number: rule.number })}
      description={<p>{t('specs.standards.rule.changeIntro')}</p>}
      onClose={onClose}
      onSubmit={() => {
        if (!same) void save()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || same} aria-disabled={busy || same} data-rule-save="">{busy ? t('specs.standards.decide.saving') : t('specs.standards.save')}</PrimaryButton>
        </>
      }
    >
      <RuleLine rule={{ ...rule, level }} />
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.standards.rule.level')}</legend>
        {(['must', 'should'] as const).map((value) => (
          <label key={value} className="flex items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-level`} checked={level === value} disabled={busy} onChange={() => setLevel(value)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-rule-level={value} />
            <span><span className="font-medium">{t(LEVEL_KEYS[value])}</span> {t(value === 'must' ? 'specs.standards.rule.mustHint' : 'specs.standards.rule.shouldHint')}</span>
          </label>
        ))}
      </fieldset>
      {allKinds.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1.5 text-label-sm font-medium">{t('specs.standards.rule.kinds')}</legend>
          {allKinds.map((kind) => (
            <label key={kind} className="flex min-w-0 items-center gap-2 text-label-sm">
              <input type="checkbox" checked={kinds.includes(kind)} disabled={busy} onChange={(event) => setKinds((now) => (event.target.checked ? [...now, kind] : now.filter((k) => k !== kind)))} className="size-4 shrink-0 accent-accent-solid" data-rule-kind={kind} />
              <span className="min-w-0 wrap-anywhere">{kind}</span>
            </label>
          ))}
          <p className="text-label-sm text-foreground/70">{kinds.length === 0 ? t('specs.standards.rule.everyProject') : t('specs.standards.rule.kindsHint')}</p>
        </fieldset>
      )}
      <div className="flex min-w-0 flex-col gap-2">
        <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-rule-owner={owner?.userId ?? ''}>
          <span className="min-w-0 wrap-anywhere">{owner ? t('specs.standards.rule.owner', { name: owner.name }) : t('specs.standards.rule.fileOwner')}</span>
          {owner && <SecondaryButton onClick={() => setOwner(null)} disabled={busy} data-rule-owner-clear="">{t('specs.standards.rule.useFileOwner')}</SecondaryButton>}
        </p>
        <PersonPicker
          people={people}
          exclude={NOBODY}
          busy={busy}
          label={t('specs.standards.rule.ownOwner')}
          addLabel={t('specs.standards.rule.setOwner')}
          onAdd={async (person) => {
            setOwner({ userId: person.userId, name: personLabel(person, t('specs.members.unnamed')) })
            return true
          }}
        />
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
