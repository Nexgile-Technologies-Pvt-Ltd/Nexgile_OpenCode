/** What waits for the person, the next deadline first. New entries wait behind a button, so that nothing moves while somebody reads. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useMemo, useState } from 'react'
import { caseInWords } from '../../runs/name.ts'
import { PartOf } from '../../runs/pages/PartOf.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import type { Answer } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { MyAbsence } from '../../people/pages/MyAbsence.tsx'
import { InOtherAreas } from '../../shell/OtherAreas.tsx'
import { beginsAtWork, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { nameOfEntry } from '../own-title.ts'
import { useAnswer, useConsole, useNow, usePlace, useTexts, type Shown } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { roleName } from '../../ui/role-name.ts'
import { Tabs } from '../../ui/Tabs.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { nearDayIn } from '../../ui/time.ts'
import { EVERYTHING, filterOf, queryOf, searchOf, WITHIN, type Filter } from '../filter.ts'
import { oftenIn } from '../often.ts'
import { stillList } from '../still-list.ts'
import type { Entry } from '../words.ts'
import { GoesOut } from './GoesOut.tsx'
import { Others } from './Others.tsx'
import { Until, type InboxPlace } from './parts.tsx'
import { Counts } from './UntilItCounts.tsx'

/** A deadline so near stands out. */
const SOON_MS = 4 * 3_600_000

/** In an area with rules for classes of information. */
const CLASSES = { path: 'inbox/classes-wait', load: async () => (await withLateTexts(import('../../classes/ClassesWait.tsx'), 'classes')).ClassesWait }

export function InboxList({ place }: { place: Pick<InboxPlace, 'area'> }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const filter = filterOf(asked)
  const after = asked.get('after')
  const go = (next: Filter, from: string | null = null): void => address.go(areaPath(place.area.id, 'inbox') + searchOf(next, from))
  const every = oftenIn(place.area)
  const counted = useAnswer('inbox.count', { params: { area: place.area.id } }, { every }).data
  const key = searchOf(filter, after)
  // "in the next 24 hours" from when the list was opened: a time that goes on would be another question each time
  const query = useMemo(() => queryOf(filter, after, serverNow()), [key])
  const known = useAnswer('inbox.list', { params: { area: place.area.id }, query }, { every })
  const later = counted?.later ?? 0
  const everything: Filter = { ...EVERYTHING, isLater: filter.isLater }
  const nothing = nothingOn(t, after, t(key !== searchOf(everything) ? (filter.search && !filter.isLater ? 'inbox.list.notFound' : 'inbox.list.nothing') : filter.isLater ? 'inbox.list.nothingLater' : 'inbox.list.empty'))
  const roles = [...new Set([...place.area.roles, ...(filter.who.startsWith('role:') ? [filter.who.slice(5)] : [])])]
  const isAtWork = address.get().kind === 'work'
  return (
    <Page title={t(isAtWork ? 'inbox.all' : 'inbox.title')}>
      <div className="max-w-4xl">
        {/* results that nobody knows are for those who look after the area. A tool, a source or a document has an owner, who may be an employee */}
        {(!isAtWork || beginsAtWork(place.area)) && <Others area={place.area.id} unknown={isAtWork ? 0 : (counted?.unknown ?? 0)} />}
        {!isAtWork && place.area.classes && <OpenPage page={CLASSES} area={place.area} />}
        {(later > 0 || filter.isLater) && (
          <Tabs
            label={t('inbox.list.which')}
            tabs={[false, true].map((isLater) => ({
              to: areaPath(place.area.id, 'inbox') + searchOf({ ...EVERYTHING, isLater }),
              name: isLater ? t('inbox.list.goesOut', { number: later >= 100 ? '99+' : later }) : t('inbox.list.waits'),
              isShown: isLater === filter.isLater,
            }))}
          />
        )}
        <InOtherAreas area={place.area.id} />
        <MyAbsence area={place.area.id} />
        <ListForm
          key={String(filter.isLater)}
          values={{ search: filter.search, who: filter.who, kind: filter.kind, within: filter.within }}
          from={after ?? ''}
          found={known.data ? { count: known.data.entries.length, hasMore: known.data.next !== null, nothing } : null}
          send={t('inbox.list.show')}
          onSend={({ search = '', who = '', kind = '', within = '' }) => go({ search, who, kind, within, isLater: filter.isLater })}
        >
          <ListField label={t('inbox.list.search')} className="min-w-0 flex-1 basis-40">
            <input name="search" type="search" maxLength={200} className={FIELD} />
          </ListField>
          <ListField label={t('inbox.list.who')} className="min-w-0 flex-1 basis-40">
            <select name="who" className={FIELD}>
              <option value="">{t('inbox.list.who.all')}</option>
              <option value="me">{t('inbox.list.who.me')}</option>
              <option value="role">{t('inbox.list.who.role')}</option>
              {roles.map((role) => (
                <option key={role} value={`role:${role}`}>
                  {roleName(texts, role)}
                </option>
              ))}
            </select>
          </ListField>
          {!filter.isLater && (
            <ListField label={t('inbox.list.kind')} className="min-w-0 flex-1 basis-32">
              <select name="kind" className={FIELD}>
                <option value="">{t('inbox.list.kind.all')}</option>
                <option value="approval">{t('inbox.list.kind.approval')}</option>
                <option value="question">{t('inbox.list.kind.question')}</option>
              </select>
            </ListField>
          )}
          <ListField label={t(filter.isLater ? 'inbox.list.goesOutWithin' : 'inbox.list.within')} className="min-w-0 flex-1 basis-32">
            <select name="within" className={FIELD}>
              <option value="">{t('inbox.list.within.all')}</option>
              {WITHIN.map((days) => (
                <option key={days} value={days}>
                  {t('inbox.list.within.days', { count: Number(days) })}
                </option>
              ))}
            </select>
          </ListField>
        </ListForm>
        {counted && !filter.isLater && <p className="mb-2 text-label text-secondary">{counted.waiting >= 1000 ? t('inbox.list.many', { number: 1000 }) : t('inbox.list.waiting', { count: counted.waiting })}</p>}
        <Entries key={`list${key}`} place={place} known={known} nothing={nothing} filter={filter} after={after} go={go} />
        {!isAtWork && maySee({ needs: 'approvals.asked_often' }, place.area.roles) && (
          <p className="mt-6 text-label">
            <Link to={areaPath(place.area.id, 'inbox', 'asked-often')} className="underline underline-offset-2">{t('inbox.list.often')}</Link>
          </p>
        )}
      </div>
    </Page>
  )
}

function Entries({ place, known, nothing, filter, after, go }: { place: Pick<InboxPlace, 'area'>; known: Shown<Answer<'inbox.list'>>; nothing: string; filter: Filter; after: string | null; go(filter: Filter, after?: string | null): void }) {
  const { t } = useTexts()
  const latest = known.data
  /** `next`: where the page after the shown ones begins. The newest answer can already have some of that page, in the place of those that were answered. */
  const [shown, setShown] = useState<Pick<Answer<'inbox.list'>, 'entries' | 'next'>>({ entries: [], next: null })
  useEffect(() => {
    if (latest) setShown((now) => (now.entries.length === 0 ? latest : now))
  }, [latest])
  const { entries, waiting } = stillList(shown.entries, latest?.entries ?? [], latest?.next === null)
  const next = shown.entries.length === 0 ? (latest?.next ?? null) : waiting > 0 || latest?.next != null ? shown.next : null
  const now = useNow()
  const times = useTimes(entries[0]?.entry.until, entries.at(-1)?.entry.until)
  const search = searchOf(filter, null)
  return (
    <KnownPart known={known}>
      <Said isAside>
        {waiting > 0 && (
          <Button className="mb-3" onClick={() => latest && setShown(latest)}>
            {t('inbox.list.new', { count: waiting })}
          </Button>
        )}
      </Said>
      {entries.length === 0 ? (
        <Notice>{nothing}</Notice>
      ) : (
        <ul className="divide-y divide-subtle rounded-lg border bg-paper">
          {entries.map(({ entry, isGone }) => (
            <Line key={entry.id} entry={entry} isGone={isGone} to={areaPath(place.area.id, 'inbox', entry.id) + search}>
              {entry.countsAt ? (
                <Counts at={entry.countsAt} />
              ) : entry.goesAt ? (
                <GoesOut at={entry.goesAt} times={times} now={now} />
              ) : (
                <span className={Date.parse(entry.until) - now < SOON_MS ? 'font-semibold' : ''}>
                  <Until until={entry.until} times={times} now={now} />
                </span>
              )}
            </Line>
          ))}
        </ul>
      )}
      <ListPages
        label={t('inbox.list.pages')}
        back={after === null ? null : { text: t('inbox.list.first'), go: () => go(filter) }}
        on={next ? { text: t('inbox.list.later'), go: () => go(filter, next) } : null}
      />
    </KnownPart>
  )
}

function Line({ entry, isGone, to, children }: { entry: Entry; isGone: boolean; to: string; children: React.ReactNode }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const { kind, effect, role, standInAsked, isOwn, hasSaidYes, goesAt, countsAt, isFarAbove, mailSender, mailInCopy, hasCameAgain, wanted, isTest } = entry
  const isDecided = goesAt !== null || countsAt !== null
  const marks = [
    isGone && t('inbox.list.gone'),
    wanted !== null && t(wanted.isOver ? 'inbox.list.wanted.over' : `inbox.list.wanted.${wanted.what}`, { day: nearDayIn(language, wanted.day) }),
    hasCameAgain && t('inbox.list.came'),
    mailSender !== null && t(`inbox.list.mail.${mailSender}`),
    mailInCopy && t('inbox.list.mail.copy'),
    isFarAbove && t('inbox.list.far'),
    isOwn && !isDecided && t('inbox.list.own'),
    hasSaidYes && t(isDecided ? 'inbox.list.yoursLater' : 'inbox.list.saidYes'),
    standInAsked && !isDecided && t('inbox.list.standIn'),
    isTest && t('runs.test'),
  ].filter((mark) => mark !== false)
  return (
    <li className={`grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_16rem] ${isGone ? 'bg-fill-hover' : ''}`}>
      <div className="min-w-0">
        {/* three requests of the same tool have the same name */}
        <Link to={to} aria-describedby={`${id}-case ${id}-until`} className="font-medium break-words underline-offset-2 hover:underline">
          {nameOfEntry(texts, entry)}
        </Link>
        <p id={`${id}-case`} className="text-label break-words text-secondary">
          {kind === 'question' ? t('inbox.list.question') : effect && t(`inbox.effect.${effect}`)} · <bdi>{visible(caseInWords(t, entry, entry.isTalk))}</bdi>
          <PartOf run={entry} />
        </p>
        {marks.length > 0 && <p className="text-label font-medium">{marks.join(' · ')}</p>}
      </div>
      <div className="text-label text-secondary">
        {!isGone && <p id={`${id}-until`}>{children}</p>}
        <p className="break-words">{role === null || role.startsWith('person:') ? t('inbox.list.byName') : roleName(texts, role)}</p>
      </div>
    </li>
  )
}
