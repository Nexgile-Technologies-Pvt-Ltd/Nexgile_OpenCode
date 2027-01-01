/**
 * Roles from groups (#1147), a part of the single sign-on settings: which group of the company's identity provider has which role here, and
 * under which name the provider sends the groups. The groups of the last test are offered, so that nobody has to copy a name (or an id:
 * Entra ID sends those) from there. So are the groups of the company's directory, when one is connected (`DirectorySection.tsx`).
 */
import { useId } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SSO_GROUP_NAME_MAX, SSO_GROUP_ROLES, SSO_GROUP_ROLES_MAX, SSO_GROUPS_ATTRIBUTE, type SsoGroupRole, type SsoProvider } from '@nexgile/platform-client'
import { Notice, SecondaryButton, TextField } from '../../pages/page-parts'
import { GROUP_FAULT_KEYS, groupFaults, groupsToOffer, withGroup, type GroupsDraft } from './sso-model'

const ROLE_KEYS: Readonly<Record<SsoGroupRole['role'], string>> = { admin: 'web.orgs.role.admin', editor: 'web.orgs.role.editor', viewer: 'web.orgs.role.viewer' }
const FIELD = 'h-9 min-w-0 rounded-md border bg-background px-3 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface GroupRolesProps {
  draft: GroupsDraft
  lastTest: SsoProvider['lastTest']
  /** The groups of the company's directory that give no role yet; null or left out: it sent no groups. */
  directory?: readonly string[] | null
  tried: boolean
  onChange(draft: GroupsDraft): void
}

export function GroupRoles({ draft, lastTest, directory = null, tried, onChange }: GroupRolesProps) {
  const { t } = useTranslation()
  const id = useId()
  const faults = groupFaults(draft.rows)
  const full = draft.rows.length >= SSO_GROUP_ROLES_MAX
  const offered = groupsToOffer(draft.rows, lastTest?.groups)
  const fromDirectory = groupsToOffer(draft.rows, directory).filter(group => !offered.includes(group))
  const setRow = (at: number, change: Partial<SsoGroupRole>) => onChange({ ...draft, rows: draft.rows.map((row, i) => (i === at ? { ...row, ...change } : row)) })
  const add = (group: string) => onChange({ ...draft, rows: withGroup(draft.rows, group) })

  function addEmpty() {
    onChange({ ...draft, rows: [...draft.rows, { group: '', role: 'viewer' }] })
    // the new line is there after this change
    requestAnimationFrame(() => document.getElementById(`${id}-group-${draft.rows.length}`)?.focus())
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-3" data-sso-groups="">
      <legend className="mb-1 text-label-sm font-medium">{t('web.sso.groups.title')}</legend>
      <p className="text-label-sm text-secondary">{t('web.sso.groups.hint')}{directory && <> {t('web.sso.groups.directoryHint')}</>}</p>
      {draft.rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {draft.rows.map((row, i) => {
            const fault = tried ? faults[i] : null
            return (
              <li key={i} className="flex flex-col gap-1" data-sso-group={row.group}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <input
                    id={`${id}-group-${i}`}
                    value={row.group}
                    aria-label={t('web.sso.groups.name')}
                    placeholder={t('web.sso.groups.name')}
                    maxLength={SSO_GROUP_NAME_MAX}
                    autoComplete="off"
                    spellCheck={false}
                    dir="auto"
                    aria-invalid={fault ? true : undefined}
                    aria-describedby={fault ? `${id}-fault-${i}` : undefined}
                    onChange={e => setRow(i, { group: e.target.value })}
                    className={`${FIELD} flex-1 basis-56 ${fault ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
                  />
                  <select
                    value={row.role}
                    aria-label={t('web.sso.groups.roleOf', { group: row.group.trim() || t('web.sso.groups.name') })}
                    onChange={e => setRow(i, { role: e.target.value as SsoGroupRole['role'] })}
                    className={`${FIELD} w-32 border-[color:var(--border-control)]`}
                  >
                    {SSO_GROUP_ROLES.map(role => <option key={role} value={role}>{t(ROLE_KEYS[role])}</option>)}
                  </select>
                  <button
                    type="button"
                    aria-label={t('web.sso.groups.remove', { group: row.group.trim() || t('web.sso.groups.name') })}
                    title={t('web.sso.groups.remove', { group: row.group.trim() || t('web.sso.groups.name') })}
                    onClick={() => onChange({ ...draft, rows: draft.rows.filter((_, at) => at !== i) })}
                    className="grid size-9 flex-none place-items-center rounded-md text-secondary hover:bg-foreground/5 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    data-sso-group-remove=""
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </button>
                </div>
                {fault && <p id={`${id}-fault-${i}`} className="text-label-sm text-destructive">{t(GROUP_FAULT_KEYS[fault])}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {!full && offered.length > 0 && <Offered name="test" label={t('web.sso.groups.offered')} groups={offered} onAdd={add} />}
      {!full && fromDirectory.length > 0 && <Offered name="directory" label={t('web.sso.groups.offeredDirectory')} groups={fromDirectory} onAdd={add} />}
      {lastTest?.groups === null && <Notice tone="error">{t('web.sso.groups.tooMany')}</Notice>}
      {/* a directory that sends the groups needs none from the sign-in */}
      {lastTest?.groups?.length === 0 && ((draft.rows.length > 0 && !directory) || draft.attribute.trim() !== '') && <Notice tone="info">{t('web.sso.groups.noneSent')}</Notice>}
      {full
        ? <p className="text-label-sm text-secondary">{t('web.sso.groups.full', { max: SSO_GROUP_ROLES_MAX })}</p>
        : <div><SecondaryButton onClick={addEmpty} data-sso-group-add="">{t('web.sso.groups.add')}</SecondaryButton></div>}
      <TextField
        id={`${id}-attribute`}
        label={t('web.sso.groups.attribute')}
        hint={t('web.sso.groups.attributeHint')}
        value={draft.attribute}
        placeholder={SSO_GROUPS_ATTRIBUTE}
        maxLength={128}
        autoComplete="off"
        spellCheck={false}
        onChange={e => onChange({ ...draft, attribute: e.target.value })}
      />
    </fieldset>
  )
}

function Offered({ name, label, groups, onAdd }: { name: 'test' | 'directory'; label: string; groups: readonly string[]; onAdd(group: string): void }) {
  return (
    <div className="flex flex-col gap-1.5" data-sso-groups-offered={name}>
      <p className="text-label-sm text-secondary">{label}</p>
      <ul className="flex max-h-44 flex-wrap gap-2 overflow-y-auto p-0.5">
        {groups.map(group => (
          <li key={group} className="max-w-full">
            <button
              type="button"
              onClick={() => onAdd(group)}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-background px-3 py-1 text-label-sm hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Plus aria-hidden="true" className="size-3.5 flex-none" />
              <bdi className="truncate">{group}</bdi>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
