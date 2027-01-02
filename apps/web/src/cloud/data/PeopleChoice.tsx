/** The people who may ask databases, to choose some of them: for a database of Cowork (WIS-4) and for a source that only a Runtime reaches (CMP-3). */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { canWorkIn, DATA_LIMITS, type Member } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { allMembers } from '../../settings/all-members'
import { ListSearch } from '../../settings/components/SettingsList'
import { nameProps } from '../../shell/display'
import { useAnswer, type Read } from '../use-answer'
import { NotRead } from './parts'
import { holdsWords } from '../../shell/find-words'

const ROWS = 50
export const nameOf = ({ displayName, email }: Pick<Member, 'displayName' | 'email'>): string => displayName || email || ''
/** Who may ask a database at all: by their role in the organisation, or through a role of its own. */
export const canAsk = (member: Pick<Member, 'role' | 'worksIn' | 'accountDeleted'>): boolean => !member.accountDeleted && canWorkIn(member, 'data')
/** Null for `orgId`: nobody asks for them yet. */
export const useAskers = (orgId: string | null): Read<Member[]> => useAnswer(orgId, async () => (await allMembers(orgId!)).filter(canAsk))

/** Who of them is chosen. Somebody who is no member any more, or may not ask any more, is not in the list, and goes with the next save. */
export const stillThere = (members: readonly Member[] | null, chosen: ReadonlySet<string>): string[] => (members ? members.filter(({ userId }) => chosen.has(userId)).map(({ userId }) => userId) : [...chosen])
export const isTooMany = (people: readonly string[]): boolean => people.length > DATA_LIMITS.people

export function PeopleChoice({ members, chosen, busy, onChosen }: { members: Read<Member[]>; chosen: ReadonlySet<string>; busy: boolean; onChosen(chosen: ReadonlySet<string>): void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [most, setMost] = useMoreLines(ROWS)
  const words = text.trim()
  const found = useMemo(() => (members.value ?? []).filter((member) => holdsWords(words, nameOf(member), member.email ?? '')), [members.value, words])
  const people = stillThere(members.value, chosen)
  const toggle = (person: string, is: boolean) => {
    const next = new Set(chosen)
    if (is) next.add(person)
    else next.delete(person)
    onChosen(next)
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {members.error !== null && <NotRead error={members.error} reading={members.reading} onRetry={members.again} />}
      {!members.value && members.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      {members.value && (
        <>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-label-sm text-secondary">{t('web.data.people.chosen', { count: people.length, number: formatNumber(people.length) })}</p>
            {members.value.length > 8 && <ListSearch label={t('web.data.people.search')} value={text} onChange={(next) => { setText(next); setMost(ROWS) }} />}
          </div>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
            {found.slice(0, most).map((member) => (
              <li key={member.userId}>
                <label className="flex min-w-0 cursor-pointer items-start gap-2.5 px-3 py-2 text-label pointer-coarse:py-3" data-person={member.userId}>
                  <input type="checkbox" checked={chosen.has(member.userId)} disabled={busy} onChange={({ target }) => toggle(member.userId, target.checked)} className="mt-1 size-4 shrink-0 accent-accent-solid" />
                  <span className="flex min-w-0 flex-col"><span className="wrap-anywhere" {...nameProps(nameOf(member))} />{member.email && member.displayName && <span className="text-label-sm text-secondary wrap-anywhere">{member.email}</span>}</span>
                </label>
              </li>
            ))}
            {found.length === 0 && <li className="px-3 py-2 text-label-sm text-secondary">{t('web.data.people.noneFound')}</li>}
          </ul>
          {found.length > most && <SecondaryButton className="self-start" onClick={() => setMost((last) => last + ROWS)} data-more-people="">{t('web.data.more')}</SecondaryButton>}
          {isTooMany(people) && <p role="alert" className="text-label-sm text-destructive">{t('web.data.people.tooMany', { max: formatNumber(DATA_LIMITS.people) })}</p>}
        </>
      )}
    </div>
  )
}
