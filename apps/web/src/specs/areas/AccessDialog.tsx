/**
 * **Give access to a part** (SGN-7), and Change for somebody who has one: who, what they may do, and which features. One
 * sentence above the buttons says what the person will see, and changes with the form.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SPECS_AREA_ROLES, type FeatureTreeNode, type Member, type SpecAreaMember, type SpecsAreaRole } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ROLE_KEYS, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PersonInput, type PeopleLoad } from '../components/PersonPicker'
import { listWithTheirs } from '../edit-version'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { personLabel } from '../org-people'
import { onlyViews } from '../permissions'
import { specsProblem } from '../specs-errors'
import { AreaPicker } from './AreaPicker'
import { areasProblem, type AreasProblem } from './model'

export const AREA_ROLE_HELP_KEYS: Readonly<Record<SpecsAreaRole, string>> = {
  editor: 'specs.areas.role.editor',
  commenter: 'specs.areas.role.commenter',
  viewer: 'specs.areas.role.viewer',
}

export interface AccessDialogProps {
  client: SpecsClient
  orgId: string
  projectId: string
  /** Somebody who has a part already: it is changed. Null: it is given to a person chosen here. */
  member: SpecAreaMember | null
  people: PeopleLoad
  /** Who cannot get one: the members of the whole project, and who has a part. */
  exclude: ReadonlySet<string>
  onClose(): void
  onSaved(member: SpecAreaMember): void
}

type Features = { status: 'loading' } | { status: 'ready'; nodes: FeatureTreeNode[] } | { status: 'error'; error: unknown }

export function AccessDialog({ client, orgId, projectId, member: given, people, exclude, onClose, onSaved }: AccessDialogProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const unnamed = t('specs.members.unnamed')
  // the list behind the dialog is read again while it is open: what is changed is the part as it was opened, and after somebody
  // else changed it, the part that this person was shown then
  const [member, setMember] = useState(given)
  const [isChanged, setIsChanged] = useState(false)
  const [person, setPerson] = useState<Member | null>(null)
  const [role, setRole] = useState<SpecsAreaRole>(member?.role ?? 'viewer')
  const [selected, setSelected] = useState<string[]>(() => member?.areas.map(a => a.documentId) ?? [])
  const [features, setFeatures] = useState<Features>({ status: 'loading' })
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AreasProblem | null>(null)
  const running = useRef(false)
  const personRef = useRef<HTMLInputElement>(null)
  const open = useRef(true)

  const read = useCallback(async () => {
    try {
      const nodes = (await client.call('specs.features.tree', { params: { orgId, projectId } })).items
      if (!open.current) return
      setFeatures({ status: 'ready', nodes })
      // one that was deleted since is no longer chosen
      const live = new Set(nodes.map(n => n.id))
      setSelected(now => now.filter(x => live.has(x)))
    } catch (error) {
      if (open.current) setFeatures({ status: 'error', error })
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    open.current = true
    void read()
    return () => {
      open.current = false
    }
  }, [read])

  const name = member ? member.displayName || unnamed : person ? personLabel(person, unnamed) : ''
  const userId = member?.userId ?? person?.userId ?? null
  const orgRole = person?.role ?? (people.status === 'ready' ? people.value.people.find(p => p.userId === userId)?.role : undefined)
  const titles = features.status === 'ready' ? selected.flatMap(x => features.nodes.find(n => n.id === x)?.title ?? []) : []

  /** What somebody else saved meanwhile comes into the form, beside what this person changed. */
  async function takeTheirs(of: string) {
    const live = (await client.call('specs.areas.list', { params: { orgId, projectId } })).items.find(m => m.userId === of) ?? null
    if (!open.current) return
    const idsOf = (m: SpecAreaMember | null) => m?.areas.map(a => a.documentId) ?? []
    if (live && role === (member?.role ?? 'viewer')) setRole(live.role)
    setSelected(now => listWithTheirs(idsOf(member), idsOf(live), now))
    // their part was taken away: it is given again, with what this person had chosen on top of it
    if (!live && people.status === 'ready') setPerson(people.value.people.find(p => p.userId === of) ?? null)
    setMember(live)
    setIsChanged(true)
  }

  async function save() {
    if (running.current || features.status !== 'ready') return
    setTouched(true)
    setProblem(null)
    setIsChanged(false)
    if (!userId) {
      personRef.current?.focus()
      return
    }
    if (selected.length === 0) return
    running.current = true
    setBusy(true)
    try {
      const saved = await client.call('specs.areas.put', { params: { orgId, projectId, userId }, body: { role, documentIds: selected, expectedUpdatedAt: member?.updatedAt ?? null } })
      if (open.current) onSaved(saved)
    } catch (error) {
      let found = areasProblem(error)
      if (found.features) await read()
      if (found.isChanged) {
        try {
          await takeTheirs(userId)
          return
        } catch (failed) {
          found = areasProblem(failed)
        }
      }
      if (open.current) setProblem(found)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  const ready = features.status === 'ready' && features.nodes.length > 0
  return (
    <SettingsDialog
      name="project-part"
      title={member ? t('specs.areas.dialog.changeTitle', { name }) : t('specs.areas.dialog.giveTitle')}
      description={<p>{t('specs.areas.dialog.intro')}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-project-part-save="">
            {busy ? t('specs.areas.dialog.saving') : t(member ? 'specs.areas.dialog.save' : 'specs.areas.dialog.give')}
          </PrimaryButton>
        </>
      }
    >
      {isChanged && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
      {!member && (
        <PersonInput<Member>
          people={people}
          exclude={exclude}
          busy={busy}
          label={t('specs.members.person')}
          value={person}
          onChange={setPerson}
          inputRef={personRef}
          problem={touched && !person ? t('specs.areas.dialog.personRequired') : undefined}
        />
      )}
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.members.role')}</legend>
        {SPECS_AREA_ROLES.map(item => (
          <label key={item} className="flex items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-role`} value={item} checked={item === role} disabled={busy} onChange={() => setRole(item)} className="mt-0.5 shrink-0" data-area-role={item} />
            <span className="min-w-0"><span className="font-medium">{t(ROLE_KEYS[item])}</span> <span className="text-foreground/70">{t(AREA_ROLE_HELP_KEYS[item])}</span></span>
          </label>
        ))}
        {onlyViews(orgRole, role) && <p className="text-label-sm text-foreground/80" aria-live="polite" data-area-only-views="">{t('specs.members.onlyViews')}</p>}
      </fieldset>
      {features.status === 'loading' && <SkeletonRows rows={3} label={t('specs.features.page.loading')} />}
      {features.status === 'error' && (
        <SpecsProblemNotice
          problem={specsProblem(features.error)}
          onRetry={() => {
            setFeatures({ status: 'loading' })
            void read()
          }}
        />
      )}
      {features.status === 'ready' && features.nodes.length === 0 && <p className="text-label-sm text-foreground/70" data-area-no-features="">{t('specs.features.spec.noFeatures')}</p>}
      {ready && <AreaPicker nodes={features.nodes} selected={selected} onChange={setSelected} busy={busy} error={touched && selected.length === 0 ? t('specs.areas.dialog.featureRequired') : null} />}
      {name && titles.length > 0 && (
        <p className="break-words rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" aria-live="polite" data-area-will-see="">
          {t('specs.areas.dialog.willSee', { count: titles.length, name, features: formatList(titles, { locale: i18n.language || 'en' }) })}
        </p>
      )}
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void save() : undefined} retrying={busy} sends />
    </SettingsDialog>
  )
}
