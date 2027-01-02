/**
 * EDT-7's Share dialog, opened by **Share** in a document's toolbar (project Owners and Admins, `members.manage`):
 * pick someone of the organisation and Viewer or Commenter, on this document only. Below, who it is shared with: each
 * person's access can be changed or taken away. Taking it away closes their open document within a few seconds (the
 * server's rights check, SPC-02).
 *
 * The people come from PLT-04's members list (`org-people.ts`, as the project's Members tab); the ones it is already
 * shared with and the person themself are left out. An organisation's view-only member can only view, whatever is
 * chosen: the dialog says so before sharing. Each change is said aloud (`aria-live`).
 *
 * It also says where somebody belongs who should write: in the project (**Members** of its settings). And it
 * offers the one-page summary (PGE-7) of a document that can have one, because whoever has to show this to somebody who
 * decides looks here first (QAL-1).
 *
 * SGN-2.2: under the organisation's people, the ones from outside (**Invite a guest**, `guests/ProjectGuests.tsx`),
 * while `specs.guests` is on and never in a personal space.
 */
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { canWorkIn, type Member, type SpecDocument, type SpecDocumentShare, SPECS_SHARE_ROLES, type SpecsShareRole } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { ROLE_KEYS, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { changedAccess } from '../components/SavedMeanwhile'
import { DocumentMenuContext, useDocumentMenuEntries } from '../editor/document-menu'
import { GUESTS_FLAG } from '../guests/model'
import { ProjectGuests } from '../guests/ProjectGuests'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { loadOrgPeople, matchPeople, personLabel, type OrgPeople } from '../org-people'
import { orgMembersInvitePath, projectOfPath, projectSettingsPath } from '../paths'
import { canInviteToOrg } from '../permissions'
import { codeOf } from '../../shell/errors'
import { specsProblem, unlessGone, type SpecsProblem } from '../specs-errors'
import { useShareDialogRequest } from './model'

type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; error: unknown }

/** A way to another page, for who needs more than this document. */
const WAY = 'rounded-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Renders the dialog of this document when its **Share** was pressed. */
export function ShareDialogHost({ orgId, projectId, specId, documentId, title, kind, client = platform }: { orgId: string; projectId: string; specId: string | null; documentId: string; title: string; kind: SpecDocument['kind']; client?: SpecsClient }) {
  const request = useShareDialogRequest()
  const [openSeq, setOpenSeq] = useState<number | null>(null)
  const seen = useRef(request?.seq ?? 0)
  useEffect(() => {
    if (!request || request.seq === seen.current) return
    seen.current = request.seq
    if (request.documentId === documentId) setOpenSeq(request.seq)
  }, [request, documentId])
  if (openSeq === null) return null
  return <ShareDialog key={openSeq} orgId={orgId} projectId={projectId} specId={specId} documentId={documentId} title={title} kind={kind} client={client} onClose={() => setOpenSeq(null)} />
}

export function ShareDialog({ orgId, projectId, specId, documentId, title, kind, client, onClose }: { orgId: string; projectId: string; specId: string | null; documentId: string; title: string; kind: SpecDocument['kind']; client: SpecsClient; onClose(): void }) {
  const { t } = useTranslation()
  const guestsOn = useFlag(GUESTS_FLAG, orgId)
  const org = useOptionalCurrentOrg()
  const personal = org?.personal === true
  const projectKey = projectOfPath(window.location.pathname)?.key
  const { session } = useSession()
  const selfId = session?.user.id ?? ''
  const [shares, setShares] = useState<Loaded<SpecDocumentShare[]>>({ status: 'loading' })
  const [people, setPeople] = useState<Loaded<OrgPeople>>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState('')
  const unnamed = t('specs.members.unnamed')

  const loadShares = useCallback(async () => {
    try {
      const list = await client.call('specs.shares.list', { params: { orgId, documentId } })
      setShares({ status: 'ready', value: list.items })
    } catch (error) {
      setShares({ status: 'error', error })
    }
  }, [client, orgId, documentId])

  useEffect(() => {
    void loadShares()
    let live = true
    loadOrgPeople(client, orgId).then(
      value => live && setPeople({ status: 'ready', value }),
      error => live && setPeople({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, loadShares])

  const nameOf = useCallback(
    (userId: string, fallback: string | null): string => {
      const person = people.status === 'ready' ? people.value.people.find(p => p.userId === userId) : undefined
      return person ? personLabel(person, unnamed) : fallback || unnamed
    },
    [people, unnamed],
  )

  /** The organisation lets them only view, so another role of a share changes nothing for them. */
  const onlyViews = (userId: string): boolean => people.status === 'ready' && people.value.people.some(p => p.userId === userId && !canWorkIn(p, 'specs'))

  const exclude = useMemo(() => new Set([selfId, ...(shares.status === 'ready' ? shares.value.map(s => s.userId) : [])]), [selfId, shares])

  /** Runs one change; true when it went through. A failure is shown in the dialog. */
  const run = async (name: string, change: () => Promise<string>): Promise<boolean> => {
    setBusy(true)
    setProblem(null)
    try {
      const sentence = await change()
      setSaid(sentence)
      await loadShares()
      return true
    } catch (error) {
      setProblem(codeOf(error) === 'version_conflict' ? changedAccess(name) : specsProblem(error))
      // someone else may have changed it meanwhile
      void loadShares()
      return false
    } finally {
      setBusy(false)
    }
  }

  const share = (person: Member, role: SpecsShareRole) =>
    run(personLabel(person, unnamed), async () => {
      const made = await client.call('specs.shares.put', { params: { orgId, documentId, userId: person.userId }, body: { role, was: null } })
      return t('specs.shares.dialog.shared', { name: personLabel(person, unnamed), role: t(ROLE_KEYS[made.role]) })
    })

  const changeRole = (item: SpecDocumentShare, role: SpecsShareRole) =>
    run(nameOf(item.userId, item.displayName), async () => {
      const made = await client.call('specs.shares.put', { params: { orgId, documentId, userId: item.userId }, body: { role, was: item.role } })
      return t('specs.shares.dialog.changed', { name: nameOf(item.userId, item.displayName), role: t(ROLE_KEYS[made.role]) })
    })

  const remove = (item: SpecDocumentShare) =>
    run(nameOf(item.userId, item.displayName), async () => {
      await unlessGone(client.call('specs.shares.remove', { params: { orgId, documentId, userId: item.userId } }))
      return t('specs.shares.dialog.removed', { name: nameOf(item.userId, item.displayName) })
    })

  return (
    <SettingsDialog
      name="share-document"
      wide
      busy={busy}
      title={t('specs.shares.dialog.title', { document: title })}
      description={<p>{t('specs.shares.dialog.description')}</p>}
      onClose={onClose}
      actions={
        <SecondaryButton type="button" onClick={onClose} disabled={busy} aria-disabled={busy} data-share-close="">
          {t('common.close')}
        </SecondaryButton>
      }
    >
      {org && projectKey && !personal && (
        <div className="flex flex-col items-start gap-1.5 text-label-sm">
          <p>{t('specs.shares.dialog.whoWrites')}</p>
          <ShellLink href={projectSettingsPath(org.slug, projectKey, 'members')} className={WAY} data-share-members="">{t('specs.shares.dialog.addToProject')}</ShellLink>
          {canInviteToOrg(org) && <ShellLink href={orgMembersInvitePath(org.slug, documentId)} className={WAY} data-share-invite="">{t('specs.members.invite')}</ShellLink>}
        </div>
      )}
      <OnePageInstead onClose={onClose} />
      <SharePicker people={people} exclude={exclude} busy={busy} onShare={share} />
      {problem && (
        <div data-share-error="">
          <SpecsProblemNotice problem={problem} />
        </div>
      )}
      <section aria-labelledby={`share-list-${documentId}`} className="flex flex-col gap-2">
        <h3 id={`share-list-${documentId}`} className="text-label font-medium">{t('specs.shares.dialog.listTitle')}</h3>
        {shares.status === 'loading' && <SkeletonRows rows={2} label={t('specs.shares.dialog.loading')} />}
        {shares.status === 'error' && <SpecsProblemNotice problem={specsProblem(shares.error)} onRetry={() => void loadShares()} />}
        {shares.status === 'ready' && shares.value.length === 0 && <p className="text-label-sm text-foreground/70" data-shares-empty="">{t('specs.shares.dialog.empty')}</p>}
        {shares.status === 'ready' && shares.value.length > 0 && (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border" data-shares-list="">
            {shares.value.map(item => {
              const name = nameOf(item.userId, item.displayName)
              return (
                <li key={item.userId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-share-row={item.userId}>
                  <span className="flex min-w-0 flex-col">
                    <span className="min-w-0 break-words text-label-sm font-medium" {...nameProps(name, 80)} />
                    {onlyViews(item.userId) && <span className="text-label-sm text-foreground/70">{t('specs.shares.dialog.orgViewer')}</span>}
                  </span>
                  <span className="flex items-center gap-2">
                    {onlyViews(item.userId) ? <OnlyViewer /> : <ShareRoleSelect value={item.role} label={t('specs.shares.dialog.roleOf', { name })} disabled={busy} onChange={role => void changeRole(item, role)} />}
                    <SecondaryButton type="button" onClick={() => void remove(item)} disabled={busy} aria-disabled={busy} aria-label={t('specs.shares.dialog.removeOf', { name })} data-share-remove={item.userId}>
                      {t('common.remove')}
                    </SecondaryButton>
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      {guestsOn && !personal && (
        <section aria-labelledby={`share-guests-${documentId}`} className="flex flex-col gap-2" data-share-guests="">
          <h3 id={`share-guests-${documentId}`} className="text-label font-medium">{t('specs.guests.outside')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.guests.outsideHint')}</p>
          <ProjectGuests orgId={orgId} projectId={projectId} from={{ documentId, title, specId, kind }} client={client} />
        </section>
      )}
      <p className="sr-only" role="status" data-share-said="">{said}</p>
    </SettingsDialog>
  )
}

/** **One-page summary** of the page's menu, for the person who opened Share to show this to somebody who decides. */
function OnePageInstead({ onClose }: { onClose(): void }) {
  const { t } = useTranslation()
  const menu = useContext(DocumentMenuContext)
  const entry = useDocumentMenuEntries().find(({ id }) => id === 'one-page')
  if (!entry) return null
  const make = () => {
    onClose()
    menu?.run(entry.id, entry.label, () => entry.onSelect?.(null))
  }
  return (
    <div className="flex flex-col items-start gap-1 text-label-sm" data-share-one-page="">
      <p>{t('specs.shares.dialog.onePage')}</p>
      {entry.href !== undefined
        ? <ShellLink href={entry.href} className={WAY}>{entry.label}</ShellLink>
        : <button type="button" onClick={make} className={`${WAY} pointer-coarse:min-h-11`}>{entry.label}</button>}
    </div>
  )
}

/** The access of somebody who can only view: there is nothing to choose. */
function OnlyViewer() {
  const { t } = useTranslation()
  return <span className="px-2 text-label-sm" data-share-role="viewer">{t(ROLE_KEYS.viewer)}</span>
}

function ShareRoleSelect({ value, label, disabled, onChange, id, className = 'h-8' }: { value: SpecsShareRole; label: string; disabled: boolean; onChange(role: SpecsShareRole): void; id?: string; className?: string }) {
  const { t } = useTranslation()
  return (
    <select
      id={id}
      value={value}
      aria-label={label}
      disabled={disabled}
      data-share-role={value}
      onChange={event => onChange(event.target.value as SpecsShareRole)}
      className={`${className} rounded-md border border-border bg-background px-2 text-label-sm`}
    >
      {SPECS_SHARE_ROLES.map(role => <option key={role} value={role}>{t(ROLE_KEYS[role])}</option>)}
    </select>
  )
}

/**
 * The person and the access to give: a type-ahead of the organisation's people (as the Members tab's) and Commenter or
 * Viewer. The dialog's own form sends it (Enter in the box picks the highlighted person first).
 */
function SharePicker({ people, exclude, busy, onShare }: { people: Loaded<OrgPeople>; exclude: ReadonlySet<string>; busy: boolean; onShare(person: Member, role: SpecsShareRole): Promise<boolean> }) {
  const { t } = useTranslation()
  const id = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [chosen, setChosen] = useState<Member | null>(null)
  const [role, setRole] = useState<SpecsShareRole>('commenter')
  /** What is given to somebody whom the organisation lets only view. */
  const onlyViews = !!chosen && !canWorkIn(chosen, 'specs')
  const input = useRef<HTMLInputElement>(null)
  const unnamed = t('specs.members.unnamed')
  const matches = useMemo(() => matchPeople(people.status === 'ready' ? people.value.people : [], exclude, query), [people, exclude, query])
  const expanded = open && query.trim() !== '' && chosen === null

  function choose(person: Member) {
    setChosen(person)
    setQuery(personLabel(person, unnamed))
    setOpen(false)
  }

  async function submit() {
    if (!chosen || busy) return
    if (await onShare(chosen, onlyViews ? 'viewer' : role)) {
      setChosen(null)
      setQuery('')
      focusSoon(() => input.current)
    }
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      const count = matches.shown.length
      if (count > 0) setActive(index => (event.key === 'ArrowDown' ? Math.min(count - 1, index + 1) : Math.max(0, index - 1)))
    } else if (event.key === 'Enter') {
      // the dialog's form must not send itself: Enter picks a person, or shares the one picked
      event.preventDefault()
      if (expanded) {
        const person = matches.shown[active]
        if (person) choose(person)
      } else void submit()
    } else if (event.key === 'Escape' && expanded) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }

  const list = useRef<HTMLUListElement>(null)
  useListRoom(list, expanded, active)
  const activeId = expanded && matches.shown[active] ? `${id}-option-${matches.shown[active]!.userId}` : undefined
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3" data-share-picker="">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end sm:gap-y-1.5">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-person`} className="text-label-sm font-medium">{t('specs.members.person')}</label>
          <input
            ref={input}
            id={`${id}-person`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={`${id}-listbox`}
            aria-activedescendant={activeId}
            aria-describedby={`${id}-person-hint`}
            autoComplete="off"
            spellCheck={false}
            value={query}
            disabled={busy || people.status !== 'ready'}
            onChange={(event) => {
              setQuery(event.target.value)
              setChosen(null)
              setOpen(true)
              setActive(0)
            }}
            enterKeyHint="done"
            onKeyDown={onKey}
            onBlur={() => setOpen(false)}
            className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-share-person=""
          />
        </div>
        <div className="relative flex min-w-0 flex-col gap-1.5 sm:order-last">
          <p id={`${id}-person-hint`} className="text-label-sm text-foreground/70" data-answer-waits={people.status === 'loading' ? '' : undefined}>
            {people.status === 'loading' ? t('specs.members.peopleLoading') : people.status === 'error' ? t('specs.members.peopleFailed') : t('specs.members.personHint')}
          </p>
          <ul
            ref={list}
            id={`${id}-listbox`}
            role="listbox"
            aria-label={t('specs.members.matches')}
            hidden={!expanded || matches.shown.length === 0}
            className="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-background py-1 shadow-modal-small"
          >
            {matches.shown.map((person, index) => (
              <li
                key={person.userId}
                id={`${id}-option-${person.userId}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(person)}
                className={`cursor-pointer px-3 py-1.5 text-label-sm ${index === active ? 'bg-foreground/[0.08]' : ''}`}
                data-share-option={person.userId}
              >
                <span className="font-medium">{personLabel(person, unnamed)}</span>
                {person.email && person.displayName && <span className="text-foreground/70"> · {person.email}</span>}
              </li>
            ))}
          </ul>
          <p aria-live="polite" className="text-label-sm text-foreground/70 empty:sr-only" data-share-matches="">
            {expanded && matches.leftOut ? t('specs.members.notHere', { name: personLabel(matches.leftOut, unnamed) }) : expanded && matches.shown.length === 0 ? t('specs.members.noMatch') : expanded && matches.more ? t('specs.members.typeMore') : ''}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          {onlyViews ? (
            <>
              <span className="text-label-sm font-medium">{t('specs.shares.dialog.access')}</span>
              <span className="-ms-2 flex h-9 items-center"><OnlyViewer /></span>
            </>
          ) : (
            <>
              <label htmlFor={`${id}-role`} className="text-label-sm font-medium">{t('specs.shares.dialog.access')}</label>
              <ShareRoleSelect id={`${id}-role`} value={role} label={t('specs.shares.dialog.access')} disabled={busy} onChange={setRole} className="h-9" />
            </>
          )}
        </div>
        <PrimaryButton type="button" onClick={() => void submit()} disabled={!chosen || busy} aria-disabled={!chosen || busy} className="h-9" data-share-button="">
          {busy ? t('specs.shares.dialog.sharing') : t('specs.shares.action')}
        </PrimaryButton>
      </div>
      {onlyViews && <p className="text-label-sm text-foreground/70" data-share-viewer-note="">{t('specs.shares.dialog.orgViewer')}</p>}
      {people.status === 'ready' && people.value.truncated && <p className="text-label-sm text-foreground/70">{t('specs.members.truncated')}</p>}
      {people.status === 'error' && <SpecsProblemNotice problem={specsProblem(people.error)} />}
    </div>
  )
}
