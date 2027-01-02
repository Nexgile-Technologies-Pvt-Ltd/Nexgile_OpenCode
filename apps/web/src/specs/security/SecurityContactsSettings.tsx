/**
 * Security contacts, a tab of a project's settings (IMP-10): the people the agent's security findings go to. Everyone
 * who can see the project reads who they are; an Owner of the project or of the organisation adds and removes them (at
 * most 20). While nobody is named, the project's Owners are the contacts. A contact whose role only reads is marked, and
 * a list on which nobody may work on a finding says so. Each change saves at once.
 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { SECURITY_FINDING_LIMITS, type SecurityContacts, type SpecProjectDetail } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { PersonPicker, type PeopleLoad } from '../components/PersonPicker'
import { saveList } from '../../settings/merge-settings'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { loadOrgPeople, personLabel } from '../org-people'
import { findingProblem, type FindingProblem } from './model'

export interface ContactsViewProps {
  /** A personal space: nobody else is there who could be named. */
  alone?: boolean
  contacts: SecurityContacts
  people: PeopleLoad
  busy: boolean
  problem: FindingProblem | null
  said: string
  onAdd(person: { userId: string; name: string }): Promise<boolean>
  onRemove(person: { userId: string; name: string }): void
}

export function ContactsView({ alone = false, contacts, people, busy, problem, said, onAdd, onRemove }: ContactsViewProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const mayChange = contacts.mayChange && !alone
  const unnamed = t('specs.members.unnamed')
  const named = contacts.source === 'named'
  // the Owners who are contacts because nobody is named may be named too
  const exclude = useMemo(() => new Set(named ? contacts.people.map(p => p.userId) : []), [contacts.people, named])
  const nobodyMayChange = contacts.people.length > 0 && !contacts.people.some(p => p.mayChangeFindings)
  const full = named && contacts.people.length >= SECURITY_FINDING_LIMITS.contacts
  return (
    <div className="flex min-w-0 flex-col gap-5" data-security-contacts={contacts.source}>
      <section aria-labelledby="security-contacts-list" className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <h3 id="security-contacts-list" className="text-label font-semibold">{t('specs.security.contacts.listTitle')}</h3>
        {!named && !alone && <p className="text-label-sm" data-security-contacts-owners="">{t('specs.security.contacts.owners')}</p>}
        {nobodyMayChange && <p className="rounded-md border border-info/50 bg-info/10 px-3 py-2 text-label-sm" data-security-contacts-nobody="">{t('specs.security.contacts.nobodyMayChange')}</p>}
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-raised">
          {contacts.people.map(person => {
            const name = person.displayName ?? unnamed
            return (
              <li key={person.userId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2 text-label-sm" data-security-contact={person.userId}>
                <span className="flex min-w-0 flex-col">
                  <span className="min-w-0 font-medium wrap-anywhere" {...nameProps(name, 80)} />
                  {!person.mayChangeFindings && <span className="text-foreground/70" data-security-contact-reads={person.userId}>{t('specs.security.contacts.readsOnly')}</span>}
                </span>
                {named && mayChange && (
                  <SecondaryButton onClick={() => onRemove({ userId: person.userId, name })} disabled={busy} aria-label={t('specs.security.contacts.removeOf', { name })} data-security-contact-remove={person.userId}>{t('common.remove')}</SecondaryButton>
                )}
              </li>
            )
          })}
        </ul>
        {mayChange && !full && (
          <PersonPicker people={people} exclude={exclude} busy={busy} label={t('specs.security.contacts.add')} addLabel={t('specs.security.people.addButton')} onAdd={person => onAdd({ userId: person.userId, name: personLabel(person, unnamed) })} />
        )}
        {mayChange && <p className="text-label-sm text-foreground/70" data-security-contacts-leaving="">{t(named ? 'specs.security.contacts.leaving' : 'specs.security.contacts.ownersLeave')}</p>}
        {mayChange && full && <p className="text-label-sm text-foreground/70">{t('specs.security.contacts.full', { max: SECURITY_FINDING_LIMITS.contacts })}</p>}
        {!contacts.mayChange && <p className="text-label-sm text-foreground/70" data-security-contacts-read-only="">{who('specs.security.contacts.ownersChange')}</p>}
        <SpecsProblemNotice problem={problem} />
        <p className="sr-only" role="status" data-security-contacts-said="">{said}</p>
      </section>
    </div>
  )
}

export function SecurityContactsSettings({ org, project, client, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onChanged(): void }) {
  const { t } = useTranslation()
  const [contacts, setContacts] = useState<{ status: 'loading' } | { status: 'ready'; value: SecurityContacts } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FindingProblem | null>(null)
  const [said, setSaid] = useState('')
  const reads = useRef(0)

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.securityContacts.get', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine === reads.current) setContacts({ status: 'ready', value })
    } catch (error) {
      // what is on the screen stays when only a later read fails
      if (mine === reads.current) setContacts(now => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, org.orgId, project.id])

  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  useChangedSettings(org.orgId, project.id, ['specs.security_contacts.changed', 'specs.member.'], () => void load())

  const mayChange = contacts.status === 'ready' && contacts.value.mayChange && !org.personal
  useEffect(() => {
    if (!mayChange) return
    let live = true
    loadOrgPeople(client, org.orgId).then(
      value => live && setPeople({ status: 'ready', value }),
      error => live && setPeople({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, mayChange, org.orgId])

  async function save(change: (named: readonly string[]) => string[], words: string): Promise<boolean> {
    if (contacts.status !== 'ready') return false
    const named = contacts.value.source === 'named' ? contacts.value.people.map(p => p.userId) : []
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      const value = await saveList(change(named), named, (userIds, expected) => client.call('specs.securityContacts.set', { params: { orgId: org.orgId, projectId: project.id }, body: { userIds, expected } }))
      setContacts({ status: 'ready', value })
      setSaid(words)
      // the navigation shows Security findings to a contact
      onChanged()
      return true
    } catch (error) {
      const found = findingProblem(error)
      setProblem(found)
      if (found.notAllowed) onChanged()
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <ProjectSettingsHeading title={t('specs.project.settings.securityContacts')} description={t('specs.security.contacts.intro')} />
      {contacts.status === 'loading' && <SkeletonRows rows={2} label={t('specs.security.loading')} />}
      {contacts.status === 'error' && <SpecsProblemNotice problem={findingProblem(contacts.error)} onRetry={() => void load()} />}
      {contacts.status === 'ready' && (
        <ContactsView
          alone={org.personal}
          contacts={contacts.value}
          people={people}
          busy={busy}
          problem={problem}
          said={said}
          onAdd={person => save(named => [...named, person.userId], t('specs.security.contacts.added', { name: person.name }))}
          onRemove={person => void save(named => named.filter(id => id !== person.userId), t('specs.security.contacts.removed', { name: person.name }))}
        />
      )}
    </div>
  )
}
