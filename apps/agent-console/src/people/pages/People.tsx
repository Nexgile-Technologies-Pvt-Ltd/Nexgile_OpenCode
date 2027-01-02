/**
 * Who has which role in the area, since when and by whom, and for administrators the way to give one, to take one back and to say that somebody has left. In a large area
 * people are looked for by name.
 */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { nothingOn } from '../../ui/empty-page.ts'
import { Link } from '../../ui/Link.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useLostRemoval } from '../../state/lost.ts'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { EVERYBODY, pathToTimes, peopleQuery, type AskedPeople } from '../asked.ts'
import { givenWords, roleName, RUNTIME_ROLES } from '../words.ts'
import { FindPerson } from './FindPerson.tsx'
import { Leavers } from './Leavers.tsx'
import { LeftElsewhere } from './LeftElsewhere.tsx'
import { AwayDialog } from './AwayDialog.tsx'
import { GiveRole, RoleEnd, TakeRole, type TakenRole } from './RoleDialogs.tsx'
import { SayOf } from './SayOf.tsx'

type Person = Answer<'people.list'>['people'][number]

const HAS_LEFT = { label: 'access.hasLeft', of: 'access.hasLeft.of', more: 'access.hasLeft.more', sure: 'access.hasLeft.sure', unsure: 'access.hasLeft.unsure' } as const

const IS_BACK = { label: 'access.away.back', of: 'access.away.back.of', more: 'access.away.back.more', sure: 'access.away.back.sure', unsure: 'access.away.back.unsure' } as const

export interface PeopleProps {
  area: AreaOfMe
  /** Who looks at the page: nobody says of themselves that they have left. */
  me: string
  asked: AskedPeople
  go(to: AskedPeople): void
}

export function People({ area, me, asked, go }: PeopleProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const known = useAnswer('people.list', { params: { area: area.id }, query: peopleQuery(asked) })
  const { data, refresh } = known
  const isAsked = asked.person + asked.role + asked.after !== ''
  const isLong = useIsLong(isAsked || data?.more === true)
  const nobody = nothingOn(t, asked.after, t('access.people.nobody'))
  const heading = useRef<HTMLHeadingElement>(null)
  /** What was done last, in words. */
  const [done, setSaid] = useState<string | null>(null)
  /** Who has left here a moment ago: they can have a role in another area too. */
  const [left, setLeft] = useState<Person | null>(null)
  /** How often something was done here: each time, somebody can have come to those who have left, or gone from them. */
  const [changes, setChanges] = useState(0)
  const setDone = (words: string | null, who: Person | null = null): void => {
    setSaid(words)
    setLeft(who)
    setChanges((before) => before + 1)
  }
  const isAdministrator = area.roles.includes('administrator')
  const isThere = ({ id }: Person): boolean => data?.people.some((one) => one.id === id) !== false
  const [onGone, onLost] = useLostRemoval(JSON.stringify(asked), known.at, isThere, (person) => {
    setDone(t('access.hasLeft.done', { name: visible(person.shownName) }), person)
    // its button is not there any more
    heading.current?.focus()
  })
  const isAway = ({ id }: Person): boolean => data?.people.some((one) => one.id === id && one.absence === null) !== true
  const [onBack, onBackLost] = useLostRemoval(JSON.stringify(asked), known.at, isAway, (person) => {
    setDone(t('access.away.back.done', { name: visible(person.shownName) }))
    heading.current?.focus()
  })
  const hasStill = ({ person, role }: TakenRole): boolean => data?.people.some(({ id, roles }) => id === person.id && roles.some((given) => given.role === role && given.source === 'hand')) !== false
  const [onTaken, onTakeLost] = useLostRemoval(JSON.stringify(asked), known.at, hasStill, ({ person, role }) => {
    const stays = person.roles.some((given) => given.role === role && given.source !== 'hand')
    setDone(t(stays ? 'access.take.stays' : 'access.take.done', { name: visible(person.shownName), role: roleName(texts, role) }))
    heading.current?.focus()
  })
  return (
    <>
      <section aria-labelledby="people" className="mb-8 max-w-3xl">
        <h2 ref={heading} tabIndex={-1} id="people" className="mb-2 text-label-lg font-semibold">
          {t('access.people')}
        </h2>
        <p className="mb-3 text-label">
          <Link to={pathToTimes(area.id)} className="text-link underline underline-offset-2 hover:no-underline">
            {t('access.times')}
          </Link>
        </p>
        <Said when={done} className="mb-3 empty:hidden">
          {done && <Notice kind="good">{done}</Notice>}
        </Said>
        {left && <LeftElsewhere key={left.id} area={area.id} person={left} />}
        {isLong && (
          <ListForm
            values={{ person: asked.person, role: asked.role }}
            from={asked.after}
            found={data ? { count: data.people.length, hasMore: data.next !== null, nothing: nobody } : null}
            send={t('runs.list.find')}
            onSend={({ person = '', role = '' }) => go({ ...EVERYBODY, person, role })}
          >
            <ListField label={t('access.people.search')} className="min-w-0 flex-1 basis-64">
              <input name="person" type="search" maxLength={200} autoComplete="off" className={FIELD} />
            </ListField>
            <ListField label={t('access.people.role')} className="basis-48">
              <select name="role" className={FIELD}>
                <option value="">{t('access.people.role.any')}</option>
                {[...new Set([...RUNTIME_ROLES, ...area.roles, ...(asked.role ? [asked.role] : [])])].map((role) => (
                  <option key={role} value={role}>
                    {roleName(texts, role)}
                  </option>
                ))}
              </select>
            </ListField>
          </ListForm>
        )}
        <KnownPart known={known}>
          {data?.people.length === 0 && <Notice>{nobody}</Notice>}
          <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
            {data?.people.map((person) => (
              <li key={person.id} className="px-4 py-3">
                <p className="font-medium break-words">{visible(person.name)}</p>
                {person.email && <p className="text-label wrap-anywhere text-secondary">{person.email}</p>}
                {person.addressTakenAt && (
                  <div className="my-2">
                    <Notice>{t('access.addressTaken', { at: momentIn(language, Date.parse(person.addressTakenAt)), name: visible(person.name) })}</Notice>
                  </div>
                )}
                {person.absence && (
                  <p className="text-label font-medium">
                    {person.absence.isNow
                      ? t('access.away.now', { until: dayIn(language, person.absence.lastDay) })
                      : t('access.away.later', { from: dayIn(language, person.absence.firstDay), until: dayIn(language, person.absence.lastDay) })}
                  </p>
                )}
                <ul className="my-2 space-y-2">
                  {person.roles.map((given) => (
                    <li key={`${given.role} ${given.source}`} data-role={given.role} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                      <div className="min-w-0 text-label wrap-anywhere">
                        <p>
                          {roleName(texts, given.role)}
                          {given.untilDay !== null && ` (${t('access.until', { day: dayIn(language, given.untilDay) })})`}
                        </p>
                        <p className="text-secondary">{t('access.since', { at: momentIn(language, Date.parse(given.since)), how: givenWords(texts, given) })}</p>
                        {given.reason !== null && <p className="text-secondary">{t('access.reason', { reason: visible(given.reason) })}</p>}
                      </div>
                      {isAdministrator && given.source === 'hand' && (
                        <div className="flex flex-wrap gap-2">
                          <RoleEnd area={area.id} person={person} role={given.role} untilDay={given.untilDay} at={known.at} refresh={refresh} onDone={setDone} />
                          <TakeRole area={area.id} person={person} role={given.role} at={known.at} refresh={refresh} onTaken={onTaken} onLost={onTakeLost} heading={() => heading.current} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {person.lastSeenOn && <p className="text-label text-secondary">{t('access.lastSeen', { at: person.lastSeenAt ? momentIn(language, Date.parse(person.lastSeenAt)) : dayIn(language, person.lastSeenOn) })}</p>}
                <p className="mt-1 text-label">
                  <Link to={pathToTimes(area.id, { search: person.email ?? person.name })} className="text-link underline underline-offset-2 hover:no-underline">
                    {t('access.times.of', { name: visible(person.shownName) })}
                  </Link>
                </p>
                {isAdministrator && (
                  <div className="mt-2 flex flex-wrap items-start gap-2">
                    <GiveRole area={area.id} person={person} at={known.at} refresh={refresh} onDone={setDone} />
                    {person.id !== me && (
                      <AwayDialog
                        label={t('access.away.say')}
                        named={t('access.away.of', { name: visible(person.shownName) })}
                        title={t('access.away.title', { name: visible(person.shownName) })}
                        more={t('access.away.more', { name: visible(person.shownName) })}
                        absence={person.absence}
                        at={known.at}
                        send={(body) => client('people.set_absence', { params: { area: area.id, person: person.id }, body })}
                        refresh={() => void refresh()}
                        onDone={({ firstDay, lastDay }) => {
                          setDone(t('access.away.done', { name: visible(person.shownName), from: dayIn(language, firstDay), until: dayIn(language, lastDay) }))
                          void refresh()
                        }}
                      />
                    )}
                    {person.id !== me && person.absence && (
                      <SayOf
                        person={person}
                        texts={IS_BACK}
                        at={known.at}
                        send={({ id }) => client('people.end_absence', { params: { area: area.id, person: id } })}
                        refresh={refresh}
                        onDone={onBack}
                        onLost={onBackLost}
                      />
                    )}
                    {person.id !== me && <SayOf person={person} texts={HAS_LEFT} at={known.at} send={({ id }) => client('people.has_left', { params: { area: area.id, person: id } })} refresh={refresh} onDone={onGone} onLost={onLost} />}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <ListPages
            label={t('access.people.pages')}
            back={asked.after ? { text: t('inbox.list.first'), go: () => go({ ...asked, after: '' }) } : null}
            on={data?.next ? { text: t('agents.list.more'), go: () => go({ ...asked, after: data.next! }) } : null}
          />
        </KnownPart>
        {isAdministrator && <FindPerson area={area.id} people={data?.people ?? []} at={known.at} refresh={refresh} onDone={setDone} />}
      </section>
      <Leavers area={area.id} mayChange={isAdministrator} changes={changes} />
    </>
  )
}
