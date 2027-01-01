/** The dialogs of the page "Groups" (CTL-15): a new group or another name for one, people into it, somebody out of it, and deleting one. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { User } from 'lucide-react'
import { STUDIO_ACCESS_LIMITS as L, type StudioAccessWho, type StudioGroup, type StudioGroupFound, type StudioGroupPerson } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../format'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { rightNames } from '../roles/RoleDialogs'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { useSettled } from '../settings/components/use-settled'
import { reportSettingsProblem } from '../settings/settings-crash'
import { apart, nameProps } from '../shell/display'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { platform } from '../shell/platform'
import { useOnce } from '../studio/once'
import { untilGone } from '../studio/studio-errors'
import { groupProblem, usesOf, type GroupProblem } from './model'

type Translate = (key: string, values?: Record<string, string | number>) => string

/** A refusal with what it names: the rights that somebody lacks, or the projects that nobody would manage. */
export function problemWords(problem: GroupProblem, t: Translate, locale: string): GroupProblem {
  if (problem.now) return { ...problem, values: { now: formatList(Object.values(problem.now).map(text => (text === '' ? t('web.groups.problem.nothing') : `“${apart(text)}”`)), { locale }) } }
  if (problem.lacked) return { ...problem, values: { rights: rightNames(problem.lacked, t, locale) } }
  if (!problem.projects) return problem
  const { names, more } = problem.projects
  const all = [...names.map(name => `“${apart(name)}”`), ...(more > 0 ? [t('web.groups.problem.moreProjects', { count: more, number: formatNumber(more, { locale }) })] : [])]
  return { ...problem, values: { projects: formatList(all, { locale }) } }
}

/** One request at a time, and what is said when it is refused. */
function useGroupRequest() {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<GroupProblem | null>(null)
  const running = useRef(false)
  async function run(work: () => Promise<void>): Promise<GroupProblem | null> {
    if (running.current) return null
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await work()
      return null
    } catch (error) {
      const found = problemWords(groupProblem(error), t, i18n.language || 'en')
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'groups')
      if (found.silent) return null
      setProblem(found)
      return found
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, setProblem, run }
}

/** A new group, or another name and description for `group`. */
export function GroupForm({ orgId, group, onSaved, onGone, onClose }: { orgId: string; group: StudioGroup | null; onSaved(group: StudioGroup): void; onGone(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState({ name: group?.name ?? '', description: group?.description ?? '' })
  const [isAsked, setAsked] = useState(false)
  /** What stood there when the person looked, or was told of it. */
  const [was, setWas] = useState({ name: group?.name ?? '', description: group?.description ?? '' })
  const name = useRef<HTMLInputElement>(null)
  const once = useOnce()
  const { busy, problem, setProblem, run } = useGroupRequest()
  const isMissing = form.name.trim() === ''
  const change = (next: Partial<typeof form>) => {
    setForm(before => ({ ...before, ...next }))
    if (problem) setProblem(null)
  }

  function submit() {
    setAsked(true)
    if (isMissing) return name.current?.focus()
    void run(async () => {
      const now = { name: form.name.trim(), description: form.description.trim() }
      if (!group) return onSaved((await once(now, idempotencyKey => platform.call('studio.groups.create', { params: { orgId }, body: now }, { idempotencyKey }))).group)
      // only what was changed here: somebody else may have written the other one meanwhile
      const body = { ...(now.name !== was.name && { name: now.name }), ...(now.description !== was.description && { description: now.description }) }
      onSaved(Object.keys(body).length === 0 ? group : await platform.call('studio.groups.update', { params: { orgId, groupId: group.id }, body: { ...body, was } }))
    }).then(found => {
      // told what somebody else wrote: whoever saves again means it
      if (found?.now) setWas(before => ({ ...before, ...found.now }))
      if (found?.isName) name.current?.focus()
      if (found?.gone) onGone()
    })
  }

  return (
    <SettingsDialog
      name="group-form"
      wide
      title={group ? t('web.groups.form.change') : t('web.groups.form.new')}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} data-group-save="">{t(busy ? 'web.groups.form.busy' : group ? 'web.groups.form.save' : 'web.groups.form.make')}</PrimaryButton>
        </>
      }
    >
      <TextField
        ref={name} id={`${id}-name`} label={t('web.groups.form.name')} value={form.name} maxLength={L.groupName} autoComplete="off" readOnly={busy} dir="auto" data-group-name=""
        onChange={event => change({ name: event.target.value })}
        error={isAsked && isMissing ? t('web.groups.problem.name') : problem?.isName ? t(problem.key) : undefined}
      />
      <TextField
        id={`${id}-description`} label={t('web.groups.form.description')} hint={t('web.groups.form.descriptionHint')} value={form.description} maxLength={L.groupDescription} autoComplete="off" readOnly={busy} dir="auto" data-group-description=""
        onChange={event => change({ description: event.target.value })}
      />
      {!problem?.isName && <ProblemNotice problem={problem} inline />}
    </SettingsDialog>
  )
}

const idOf = (who: StudioAccessWho) => who.id
const nameOf = (who: StudioAccessWho) => who.name || (who.kind === 'person' ? who.email : '')

/** People of the organisation for a group, several in one step. Who is in it already is shown and cannot be chosen. */
export function AddPeople({ orgId, group, onAdded, onClose }: { orgId: string; group: StudioGroup; onAdded(names: readonly string[], isAll: boolean): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const roleLabel = useRoleLabel()
  const id = useId()
  const [search, setSearch] = useState('')
  const asked = useSettled(search.trim(), 250)
  const { state, reload } = useLoaded(`group-find:${group.id}:${asked}`, () => platform.call('studio.groups.find', { params: { orgId, groupId: group.id }, query: { q: asked } }))
  // while the next answer is read, the one before stays: the list does not jump under the pointer
  const before = useRef<StudioGroupFound | null>(null)
  if (state.status === 'ready') before.current = state.data
  const answer = state.status === 'error' ? null : before.current
  const [chosen, setChosen] = useState<readonly StudioAccessWho[]>([])
  const [isMissing, setMissing] = useState(false)
  const { busy, problem, setProblem, run } = useGroupRequest()
  const shown = answer ? [...chosen.filter(who => !answer.found.some(one => one.who.id === who.id)).map(who => ({ who, isIn: false })), ...answer.found] : []

  function toggle(who: StudioAccessWho) {
    setMissing(false)
    if (problem) setProblem(null)
    setChosen(now => (now.some(one => one.id === who.id) ? now.filter(one => one.id !== who.id) : [...now, who]))
  }

  function submit() {
    if (chosen.length === 0) return setMissing(true)
    const added: string[] = []
    void run(async () => {
      for (const who of chosen) {
        await platform.call('studio.groups.add', { params: { orgId, groupId: group.id, userId: who.id }, body: {} })
        added.push(nameOf(who))
        setChosen(now => now.filter(one => one.id !== who.id))
      }
    }).then(found => {
      if (added.length > 0) onAdded(added, found === null)
      if (found?.gone) reload()
    })
  }

  return (
    <SettingsDialog
      name="group-add"
      wide
      scrollBody
      steady
      title={<span className="wrap-anywhere">{t('web.groups.add.title', { group: apart(group.name) })}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} data-group-add-confirm="">
            {busy ? t('web.groups.add.busy') : chosen.length > 0 ? t('web.groups.add.confirmOf', { count: chosen.length, number: formatNumber(chosen.length, { locale: i18n.language || 'en' }) }) : t('web.groups.add.confirm')}
          </PrimaryButton>
        </>
      }
    >
      <ListSearch label={t('web.groups.add.search')} value={search} onChange={setSearch} />
      {isMissing && <p role="alert" className="text-label-sm text-destructive" data-group-add-missing="">{t('web.groups.add.missing')}</p>}
      <ProblemNotice problem={problem} inline />
      {state.status === 'loading' && !answer && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="group-find" />}
      {answer && shown.length === 0 && <p role="status" className="text-label-sm text-secondary" data-group-add-none="">{t('web.groups.add.nobody')}</p>}
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" aria-label={t('web.groups.add.people')}>
          {shown.map(({ who, isIn }) => (
            <li key={idOf(who)}>
              <label className={`flex min-h-10 min-w-0 items-center gap-2.5 px-3 py-2 text-label-sm ${isIn ? 'text-secondary' : 'cursor-pointer hover:bg-fill-hover'}`}>
                <input
                  type="checkbox" checked={isIn || chosen.some(one => one.id === who.id)} disabled={isIn || busy} onChange={() => toggle(who)} aria-describedby={`${id}-${who.id}`}
                  className="size-4 shrink-0 accent-accent" data-group-candidate={who.id}
                />
                <User aria-hidden="true" className="size-4 shrink-0 text-secondary" />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className="font-medium" {...nameProps(nameOf(who) || t('web.settings.members.unnamed'))} />
                  <span id={`${id}-${who.id}`} className="block text-caption text-secondary">{isIn ? t('web.groups.add.isIn') : who.kind === 'person' ? [who.name ? who.email : '', roleLabel(who.role)].filter(Boolean).join(' · ') : ''}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {answer?.more && <p className="text-caption text-secondary">{t('web.groups.add.more')}</p>}
    </SettingsDialog>
  )
}

/** What a group has, in words: "2 budgets, 1 role and 1 set of rules". */
export function usedWords(group: StudioGroup, t: Translate, locale: string): string {
  return formatList(usesOf(group).map(({ use, count }) => t(`web.groups.uses.${use}`, { count, number: formatNumber(count, { locale }) })), { locale })
}

export function DeleteGroup({ orgId, group, onDone, onGone, onClose }: { orgId: string; group: StudioGroup; onDone(): void; onGone(): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const used = usedWords(group, t, locale)
  return (
    <ConfirmDialog
      name="group-delete"
      danger
      title={<span className="wrap-anywhere">{t('web.groups.delete.title', { group: apart(group.name) })}</span>}
      description={
        <>
          <p>{t('web.groups.delete.people', { count: group.people, number: formatNumber(group.people, { locale }) })}</p>
          <p data-group-delete-uses={usesOf(group).length}>{used ? t('web.groups.delete.uses', { uses: used }) : t('web.groups.delete.unused')}</p>
        </>
      }
      confirmLabel={t('web.groups.delete.confirm')}
      busyLabel={t('web.groups.delete.busy')}
      describe={error => problemWords(groupProblem(error), t, locale)}
      onConfirm={async () => {
        try {
          await untilGone(platform.call('studio.groups.delete', { params: { orgId, groupId: group.id }, body: {} }))
        } catch (error) {
          // it came from the directory in the same moment, or is none any more
          if (!groupProblem(error).gone) throw error
          return onGone()
        }
        onDone()
      }}
      onClose={onClose}
    />
  )
}

export function TakeOut({ orgId, group, person, onDone, onClose }: { orgId: string; group: StudioGroup; person: StudioGroupPerson; onDone(): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const used = usedWords(group, t, locale)
  return (
    <ConfirmDialog
      name="group-take"
      danger
      title={<span className="wrap-anywhere">{t('web.groups.take.title', { name: apart(person.name || person.email), group: apart(group.name) })}</span>}
      description={used ? <p>{t('web.groups.take.uses', { uses: used })}</p> : undefined}
      confirmLabel={t('web.groups.take.confirm')}
      busyLabel={t('web.groups.take.busy')}
      describe={error => problemWords(groupProblem(error), t, locale)}
      onConfirm={async () => {
        try {
          await untilGone(platform.call('studio.groups.remove', { params: { orgId, groupId: group.id, userId: person.id }, body: {} }))
        } catch (error) {
          if (!groupProblem(error).gone) throw error
        }
        onDone()
      }}
      onClose={onClose}
    />
  )
}
