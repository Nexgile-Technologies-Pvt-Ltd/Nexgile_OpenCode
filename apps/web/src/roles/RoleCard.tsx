/** One role (CTL-3): a built-in one to look at, an own one to change. What somebody else saved meanwhile is said before anything is overwritten. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Trash2 } from 'lucide-react'
import { OWN_ROLE_LIMITS, type OwnRole, type OwnRoleList } from '@nexgile/platform-client'
import { formatDate } from '../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { apart, nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { BUILT_IN_WORDS, changesOf, formOf, isTaken, onTopOf, type RoleForm, type ShownRole, unseenRights } from './model'
import { RightsTable } from './RightsTable'
import { Description, heldBy, RoleProblemNotice, useRoleRequest } from './RoleDialogs'

/** What is changed and not saved yet, with the role as it was read then. */
export interface Draft { form: RoleForm; was: OwnRole }

const CARD = '@container flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-5'

export function BuiltInCard({ role, isMapOn, onCopy }: { role: Extract<ShownRole, { kind: 'builtIn' }>; isMapOn: boolean; onCopy: (() => void) | null }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-role-card={role.id}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <h2 id={id} className="text-label-lg font-semibold">{t(BUILT_IN_WORDS[role.id].name)}</h2>
          <p className="text-label-sm text-secondary">{t(BUILT_IN_WORDS[role.id].about)}</p>
        </div>
        {onCopy && <SecondaryButton className="gap-1.5" onClick={onCopy} data-role-copy=""><Copy aria-hidden="true" className="size-3.5" />{t('web.roles.card.copy')}</SecondaryButton>}
      </div>
      <Notice tone="info">{t('web.roles.card.builtIn')}</Notice>
      <RightsTable rights={role.rights} saved={role.rights} newRights={[]} unseen={unseenRights(isMapOn)} mine={role.rights} busy={false} onChange={null} />
    </section>
  )
}

export interface OwnRoleCardProps {
  orgId: string
  isMapOn: boolean
  list: OwnRoleList
  role: OwnRole
  draft: Draft | null
  /** It was saved just now, and nothing was done since. */
  isSaved: boolean
  onDraft(draft: Draft | null): void
  onSaved(role: OwnRole): void
  onReadAgain(): void
  onCopy: (() => void) | null
  onDelete(): void
}

export function OwnRoleCard({ orgId, isMapOn, list, role, draft, isSaved, onDraft, onSaved, onReadAgain, onCopy, onDelete }: OwnRoleCardProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const name = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [isAsked, setAsked] = useState(false)
  const { busy, problem, setProblem, run } = useRoleRequest()
  const { form, was } = draft ?? { form: formOf(role), was: role }
  const changes = changesOf(form, was)
  const isConflict = draft !== null && was.version !== role.version
  const wrong = form.name.trim() === '' ? 'web.roles.problem.name' : form.name.trim() !== was.name && isTaken(form.name, list, role.id) ? 'web.roles.problem.nameTaken' : null
  const locale = i18n.language || 'en'

  function change(next: Partial<RoleForm>) {
    const form2 = { ...form, ...next }
    if (problem) setProblem(null)
    onDraft(changesOf(form2, was) === null && form2.name === was.name && form2.description === was.description ? null : { form: form2, was })
  }

  function save() {
    setAsked(true)
    if (!changes || isConflict) return
    if (wrong) return name.current?.focus()
    void run(async () => {
      const now = await platform.call('roles.update', { params: { orgId, roleId: role.id }, body: changes })
      setAsked(false)
      onSaved(now)
    }).then(found => {
      if (found?.isConflict || found?.gone) onReadAgain()
      if (found?.isName) name.current?.focus()
    })
  }

  /** The buttons that were pressed go away with what they were about. */
  function settle(next: Draft | null) {
    setProblem(null)
    setAsked(false)
    onDraft(next)
    heading.current?.focus()
  }

  const shown = nameProps(role.name)
  const by = role.updatedBy?.name
  return (
    <section aria-labelledby={id} className={CARD} data-role-card={role.id} data-role-version={role.version}>
      <form className="flex min-w-0 flex-col gap-4" noValidate onSubmit={event => { event.preventDefault(); save() }}>
        <div className="-mx-4 -mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-t-lg border-b border-border bg-raised px-4 py-3 sm:-mx-5 sm:-mt-5 sm:px-5 [@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:top-0 [@media(min-height:32rem)]:z-10">
          <div className="flex min-w-0 flex-1 basis-40 flex-col">
            <h2 ref={heading} id={id} tabIndex={-1} className="text-label-lg font-semibold outline-none wrap-anywhere" {...shown} />
            <p className="text-caption text-secondary wrap-anywhere">{role.madeFrom === null ? t('web.roles.card.madeFromNothing') : t('web.roles.card.madeFrom', { role: apart(madeFromWords(role.madeFrom, t)) })}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {draft && !isConflict && <SecondaryButton onClick={() => settle(null)} disabled={busy} data-role-discard="">{t('web.roles.card.discard')}</SecondaryButton>}
            <PrimaryButton type="submit" disabled={busy || changes === null || isConflict} aria-busy={busy} data-role-save="">{busy ? t('web.roles.card.saving') : t('common.save')}</PrimaryButton>
          </div>
        </div>
        {isConflict && (
          <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-role-conflict="">
            <span className="wrap-anywhere">{by ? t('web.roles.card.changedBy', { name: apart(by) }) : t('web.roles.problem.changedElsewhere')}</span>
            <span className="flex flex-wrap gap-2">
              <SecondaryButton onClick={() => settle({ form: onTopOf(form, was, role), was: role })} disabled={busy} data-role-keep-mine="">{t('web.roles.card.keepMine')}</SecondaryButton>
              <SecondaryButton onClick={() => settle(null)} disabled={busy} data-role-take-theirs="">{t('web.roles.card.takeTheirs')}</SecondaryButton>
            </span>
          </div>
        )}
        {!problem?.isConflict && !problem?.isName && <RoleProblemNotice problem={problem} />}
        <p role="status" className="text-label-sm text-secondary empty:hidden" data-role-saved="">{!isSaved || draft ? '' : role.holders.reach + role.holders.tokens === 0 ? t('web.roles.card.savedForNobody') : t('web.roles.card.saved', { who: heldBy(role, t, locale) })}</p>
        <TextField ref={name} id={`${id}-name`} label={t('web.roles.form.name')} value={form.name} maxLength={OWN_ROLE_LIMITS.name} autoComplete="off" readOnly={busy} onChange={event => change({ name: event.target.value })} error={(isAsked || form.name.trim() !== '') && wrong ? t(wrong) : problem?.isName ? t(problem.key) : null} data-role-name="" />
        <Description id={`${id}-description`} value={form.description} busy={busy} onChange={description => change({ description })} />
        <RightsTable rights={form.rights} saved={was.rights} newRights={role.newRights} unseen={unseenRights(isMapOn, [...formOf(was).rights, ...form.rights])} mine={list.mine} busy={busy} onChange={rights => change({ rights })} />
      </form>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p className="min-w-0 text-caption text-secondary wrap-anywhere">{by ? t('web.roles.card.lastBy', { name: apart(by), date: formatDate(role.updatedAt, { locale }) }) : t('web.roles.card.last', { date: formatDate(role.updatedAt, { locale }) })}</p>
        <div className="flex flex-wrap gap-2">
          {onCopy && <SecondaryButton className="gap-1.5" onClick={onCopy} data-role-copy=""><Copy aria-hidden="true" className="size-3.5" />{t('web.roles.card.copy')}</SecondaryButton>}
          <DangerButton className="gap-1.5" onClick={onDelete} data-role-delete=""><Trash2 aria-hidden="true" className="size-3.5" />{t('web.roles.card.delete')}</DangerButton>
        </div>
      </div>
    </section>
  )
}

/** A role that was made from a built-in one keeps its id as the name that it was made from. */
function madeFromWords(from: string, t: (key: string) => string): string {
  return Object.hasOwn(BUILT_IN_WORDS, from) ? t(BUILT_IN_WORDS[from as keyof typeof BUILT_IN_WORDS].name) : from
}
