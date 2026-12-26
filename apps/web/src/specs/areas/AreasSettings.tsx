/**
 * **Access to parts**, a tab of a project's settings (SGN-7, docs/specs/areas.md): the people who have a role on a part of
 * the project only, with their features; giving, changing and taking it away; and **What can this person see?** for
 * anybody of the organisation. For the project's Owners and Admins (`members.manage`), while `specs.areas` is on.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Member, OrgRole, SpecAreaMember, SpecAreaMembersList, SpecProjectDetail } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ROLE_KEYS, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PersonInput, type PeopleLoad } from '../components/PersonPicker'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { loadOrgPeople, personLabel } from '../org-people'
import { onlyViews } from '../permissions'
import { AccessDialog } from './AccessDialog'
import { areasProblem } from './model'
import { SeesDialog } from './SeesDialog'

interface RowActions {
  onSees(member: SpecAreaMember): void
  onChange(member: SpecAreaMember): void
  onRemove(member: SpecAreaMember): void
}

/** The people with a part, apart from the requests (unit tests render it with `react-dom/server`). */
export function PartsList({ list, orgRoles, ...actions }: { list: SpecAreaMembersList; orgRoles?: ReadonlyMap<string, OrgRole> } & RowActions) {
  const { t, i18n } = useTranslation()
  if (list.items.length === 0) return <p className="text-label-sm text-foreground/70" data-parts-empty="">{t('specs.areas.empty')}</p>
  return (
    <ul aria-label={t('specs.areas.title')} className="flex flex-col divide-y divide-border rounded-md border border-border" data-parts-list={list.items.length}>
      {list.items.map(member => {
        const name = member.displayName || t('specs.members.unnamed')
        return (
          <li key={member.userId} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5" data-part-member={member.userId}>
            <div className="flex min-w-0 flex-col gap-0.5 text-label-sm">
              <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <span className="min-w-0 break-words font-medium" {...nameProps(name, 80)} />
                <span className="text-foreground/70" data-part-role={member.role}>{t(ROLE_KEYS[member.role])}</span>
              </p>
              {onlyViews(orgRoles?.get(member.userId), member.role) && <p className="min-w-0 text-foreground/80" data-part-only-views="">{t('specs.members.onlyViews')}</p>}
              <p className="min-w-0 break-words text-foreground/80" data-part-features={member.areas.length}>
                {member.areas.length === 0 ? t('specs.areas.noFeatures') : formatList(member.areas.map(a => a.title), { locale: i18n.language || 'en' })}
              </p>
            </div>
            <span className="flex flex-wrap gap-2">
              <SecondaryButton onClick={() => actions.onSees(member)} aria-label={t('specs.areas.sees.of', { name })} data-part-sees="">{t('specs.areas.sees.button')}</SecondaryButton>
              {!list.isOpen && <SecondaryButton onClick={() => actions.onChange(member)} aria-label={t('specs.areas.changeOf', { name })} data-part-change="">{t('specs.areas.change')}</SecondaryButton>}
              <SecondaryButton onClick={() => actions.onRemove(member)} aria-label={t('specs.areas.removeOf', { name })} data-part-remove="">{t('specs.areas.remove')}</SecondaryButton>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

type Dialog = { kind: 'give' } | { kind: 'change' | 'remove'; member: SpecAreaMember } | { kind: 'sees'; person: { userId: string; name: string } }

export function AreasSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const orgId = org.orgId
  const projectId = project.id
  const unnamed = t('specs.members.unnamed')
  const read = useCallback(() => client.call('specs.areas.list', { params: { orgId, projectId } }), [client, orgId, projectId])
  const { state, reload } = useQuietRead<SpecAreaMembersList>(read, orgId, projectId)
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  const [members, setMembers] = useState<readonly string[]>([])
  const [asked, setAsked] = useState<Member | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    loadOrgPeople(client, orgId).then(
      value => live && setPeople({ status: 'ready', value }),
      error => live && setPeople({ status: 'error', error }),
    )
    // who has a role on all of it cannot get a part; without this list the server says so
    const wholeProject = async () => {
      const ids: string[] = []
      let cursor: string | undefined
      do {
        const page = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
        ids.push(...page.items.map(m => m.userId))
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      if (live) setMembers(ids)
    }
    wholeProject().catch(() => undefined)
    return () => {
      live = false
    }
  }, [client, orgId, projectId])

  const list = state.status === 'ready' ? state.value : null
  const exclude = useMemo(
    () => new Set([...members, ...(list?.items.map(m => m.userId) ?? []), ...(people.status === 'ready' ? people.value.people.filter(p => p.role === 'owner' || p.role === 'admin').map(p => p.userId) : [])]),
    [members, list, people],
  )
  const orgRoles = useMemo(() => new Map<string, OrgRole>(people.status === 'ready' ? people.value.people.map(p => [p.userId, p.role]) : []), [people])
  const close = () => setDialog(null)
  const personOf = (member: SpecAreaMember) => ({ userId: member.userId, name: member.displayName || unnamed })

  return (
    <div className="flex min-w-0 flex-col gap-5" data-areas-settings="">
      <ProjectSettingsHeading title={t('specs.areas.title')} description={t('specs.areas.description')} />
      {notice && <Notice tone="info">{notice}</Notice>}
      {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.areas.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={areasProblem(state.error)} onRetry={() => void reload(false)} />}
      {list && (
        <>
          {list.isOpen ? (
            <Notice tone="info"><span data-parts-open="">{t('specs.areas.open')}{list.items.length > 0 && <> {t('specs.areas.openKept')}</>}</span></Notice>
          ) : (
            <PrimaryButton className="self-start" onClick={() => { setNotice(null); setDialog({ kind: 'give' }) }} data-give-part="">{t('specs.areas.give')}</PrimaryButton>
          )}
          <PartsList
            list={list}
            orgRoles={orgRoles}
            onSees={member => setDialog({ kind: 'sees', person: personOf(member) })}
            onChange={member => { setNotice(null); setDialog({ kind: 'change', member }) }}
            onRemove={member => { setNotice(null); setDialog({ kind: 'remove', member }) }}
          />
        </>
      )}
      <section aria-labelledby={`${id}-sees`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`} data-ask-sees="">
        <h3 id={`${id}-sees`} className="text-label font-semibold">{t('specs.areas.sees.button')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.areas.sees.hint')}</p>
        <PersonInput<Member>
          people={people}
          exclude={NOBODY}
          busy={false}
          label={t('specs.members.person')}
          value={asked}
          onChange={setAsked}
          onEnter={() => asked && setDialog({ kind: 'sees', person: { userId: asked.userId, name: personLabel(asked, unnamed) } })}
        >
          <SecondaryButton className="h-9" disabled={!asked} aria-disabled={!asked} onClick={() => asked && setDialog({ kind: 'sees', person: { userId: asked.userId, name: personLabel(asked, unnamed) } })} data-ask-sees-show="">
            {t('specs.areas.sees.show')}
          </SecondaryButton>
        </PersonInput>
      </section>
      {dialog?.kind === 'sees' && <SeesDialog client={client} orgId={orgId} projectId={projectId} person={dialog.person} onClose={close} />}
      {(dialog?.kind === 'give' || dialog?.kind === 'change') && (
        <AccessDialog
          client={client}
          orgId={orgId}
          projectId={projectId}
          member={dialog.kind === 'change' ? dialog.member : null}
          people={people}
          exclude={exclude}
          onClose={close}
          onSaved={saved => {
            close()
            setNotice(t(dialog.kind === 'change' ? 'specs.areas.changed' : 'specs.areas.given', { name: saved.displayName || unnamed }))
            void reload(true)
          }}
        />
      )}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          name="remove-project-part"
          danger
          title={t('specs.areas.removeTitle', { name: dialog.member.displayName || unnamed })}
          description={<p>{t('specs.areas.removeDescription')}</p>}
          confirmLabel={t('specs.areas.remove')}
          busyLabel={t('specs.areas.removing')}
          describe={error => {
            const found = areasProblem(error)
            if (found.notAllowed) onNotAllowed()
            return found
          }}
          onClose={close}
          onConfirm={async () => {
            const { member } = dialog
            try {
              await client.call('specs.areas.remove', { params: { orgId, projectId, userId: member.userId } })
            } catch (error) {
              // taken away meanwhile, in another tab or by somebody else: it is gone either way
              if (!areasProblem(error).gone) throw error
            }
            close()
            setNotice(t('specs.areas.removed', { name: member.displayName || unnamed }))
            await reload(true)
          }}
        />
      )}
    </div>
  )
}

const NOBODY: ReadonlySet<string> = new Set()
