/**
 * **Who can read the copies** (SRC-6, #908): the same people as at the source, people an Admin names, or everyone where the
 * files go. The last one opens files that may be closed at the source, so it says so and asks for a second yes. Used when a
 * place is connected and when it is changed later. It keeps nothing itself but the list of people to choose from.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { KNOWLEDGE_READERS_MAX_PEOPLE, type KnowledgeReadersRule, type Member, type PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { Choice } from '../../settings/components/form-fields'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { PersonPicker, type PeopleLoad } from '../components/PersonPicker'
import { loadOrgPeople, personLabel } from '../org-people'
import { everyoneWords, isFull, readersFault, type ReadersDraft } from './readers-model'

export interface ReadersChoiceProps {
  draft: ReadersDraft
  orgId: string
  /** Null: the files are the organisation's own. */
  projectId: string | null
  /** SRC-8: the source is for some projects alone, so "everyone" is who can open one of them. */
  shared?: boolean
  /** What the place is called that they come from. */
  system: string
  client: Pick<PlatformClient, 'call'>
  busy: boolean
  /** What is missing is said once the person tried to go on. */
  asked: boolean
  /** The connection is gone: nobody can say any more who may open the files there. */
  withoutSource?: boolean
  /** The source never says it (Notion): that is told, and the answers are the same as without a connection. */
  notTold?: boolean
  onChange(draft: ReadersDraft): void
}

export function ReadersChoice({ draft, orgId, projectId, shared = false, system, client, busy, asked, withoutSource = false, notTold = false, onChange }: ReadersChoiceProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  // Nobody else is in a personal space, so there is nobody to choose
  const alone = useOptionalCurrentOrg()?.personal === true
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  const list = useRef<HTMLDivElement>(null)
  const named = draft.rule === 'people'
  useEffect(() => {
    if (!named) return
    let gone = false
    loadOrgPeople(client, orgId).then(
      (value) => {
        if (!gone) setPeople({ status: 'ready', value })
      },
      (error: unknown) => {
        if (!gone) setPeople({ status: 'error', error })
      },
    )
    return () => {
      gone = true
    }
  }, [client, orgId, named])

  const fault = asked ? readersFault(draft) : null
  const known = new Map<string, Member>(people.status === 'ready' ? people.value.people.map((p) => [p.userId, p]) : [])
  const nameOf = (userId: string) => {
    const person = known.get(userId)
    return person ? personLabel(person, t('specs.members.unnamed')) : t(people.status === 'loading' ? 'specs.knowledge.loading' : 'specs.members.unnamed')
  }
  const everyone = everyoneWords(projectId, shared)
  const options: Array<{ value: KnowledgeReadersRule; label: string; hint: string }> = [
    ...(withoutSource || notTold ? [] : [{ value: 'source' as const, label: t('specs.knowledge.readers.source', { system }), hint: t('specs.knowledge.readers.sourceHint', { system }) }]),
    ...(alone ? [] : [{ value: 'people' as const, label: t('specs.knowledge.readers.people'), hint: t(shared ? 'specs.knowledge.readers.peopleHintShared' : 'specs.knowledge.readers.peopleHint') }]),
    { value: 'everyone', label: t(everyone.answer), hint: t('specs.knowledge.readers.everyoneHint', { system }) },
  ]
  return (
    <div className="flex min-w-0 flex-col gap-3" data-readers-choice={draft.rule}>
      {notTold && <p className="text-label-sm" data-readers-not-told="">{t('specs.knowledge.readers.notTold', { system })}</p>}
      <Choice legend={t('specs.knowledge.readers.legend')} name="readers" value={draft.rule} busy={busy} onPick={(rule: KnowledgeReadersRule) => onChange({ ...draft, rule, sure: false })} options={options} />
      {named && (
        <div ref={list} tabIndex={-1} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-readers-people="">
          {draft.people.length > 0 && (
            <ul className="flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-y-auto" aria-label={t('specs.knowledge.readers.chosen')}>
              {draft.people.map((userId) => (
                <li key={userId} className="flex min-w-0 items-center justify-between gap-2 py-1 text-label-sm" data-reader={userId}>
                  <span className="min-w-0 wrap-anywhere">{nameOf(userId)}</span>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t('specs.knowledge.readers.takeOff', { name: nameOf(userId) })}
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded text-foreground/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    onClick={() => {
                      onChange({ ...draft, people: draft.people.filter((p) => p !== userId) })
                      // the button goes with its row
                      list.current?.focus()
                    }}
                    data-reader-off=""
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {isFull(draft.people) ? (
            <p className="text-label-sm">{t('specs.knowledge.readers.full', { max: formatNumber(KNOWLEDGE_READERS_MAX_PEOPLE, { locale: i18n.language || 'en' }) })}</p>
          ) : (
            <PersonPicker
              people={people}
              exclude={new Set(draft.people)}
              busy={busy}
              label={t('specs.knowledge.readers.addPerson')}
              addLabel={t('specs.knowledge.readers.add')}
              onAdd={async (person) => {
                onChange({ ...draft, people: [...draft.people, person.userId] })
                return true
              }}
            />
          )}
          {fault?.at === 'people' && (
            <p role="alert" className="text-label-sm text-destructive" data-readers-fault="people">
              {t(fault.key)}
            </p>
          )}
        </div>
      )}
      {draft.rule === 'everyone' && (
        <div className="flex min-w-0 flex-col gap-2" data-readers-everyone="">
          <Notice>{t(everyone.warning, { system })}</Notice>
          <div className="flex items-start gap-2 text-label-sm">
            <input
              type="checkbox"
              id={`${id}-sure`}
              checked={draft.sure}
              disabled={busy}
              aria-invalid={fault?.at === 'sure' ? true : undefined}
              aria-describedby={fault?.at === 'sure' ? `${id}-sure-error` : undefined}
              onChange={(event) => onChange({ ...draft, sure: event.target.checked })}
              className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
              data-readers-sure=""
            />
            <label htmlFor={`${id}-sure`} className="cursor-pointer">
              {t('specs.knowledge.readers.everyoneSure')}
            </label>
          </div>
          {fault?.at === 'sure' && (
            <p id={`${id}-sure-error`} role="alert" className="text-label-sm text-destructive" data-readers-fault="sure">
              {t(fault.key)}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
