/** `access/roles`: who had which role from when until when, who gave and took it and why. For the question what somebody was allowed on a day in the past. */
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { type AskedTimes, pathToTimes, timesAsked, timesQuery } from '../asked.ts'
import { endWords, givenWords, roleName, type RoleTime, RUNTIME_ROLES } from '../words.ts'

export function RoleTimes({ area }: { area: AreaOfMe }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const asked = timesAsked(address.query())
  const known = useAnswer('people.role_times', { params: { area: area.id }, query: timesQuery(asked) })
  const named = useAnswer('people.roles', { params: { area: area.id } }).data?.roles.map(({ role }) => role) ?? RUNTIME_ROLES
  const { data } = known
  const go = (to: Partial<AskedTimes>): void => address.go(pathToTimes(area.id, to))
  const nothing = nothingOn(t, asked.after, t('access.times.nothing'))
  return (
    <Page
      title={t('access.times')}
      known={known}
      above={
        <p className="mb-3">
          <Link to={areaPath(area.id, 'access')} className="text-label text-link underline underline-offset-2 hover:no-underline">
            {t('access.times.back')}
          </Link>
        </p>
      }
    >
      <section aria-labelledby="role-times" className="max-w-6xl">
        <h2 id="role-times" className="sr-only">
          {t('access.times')}
        </h2>
        {data && <p className="mb-4 max-w-3xl text-label text-secondary">{t('access.times.more', { timeZone: data.timeZone })}</p>}
        <ListForm
          values={{ search: asked.search, role: asked.role, day: asked.day }}
          from={asked.after}
          found={data ? { count: data.times.length, hasMore: data.next !== null, nothing } : null}
          send={t('runs.list.find')}
          onSend={(to) => go(to)}
        >
          <ListField label={t('access.people.search')} className="min-w-0 flex-1 basis-56">
            <input name="search" type="search" maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
          <ListField label={t('access.role')} className="min-w-0 basis-48">
            <select name="role" className={FIELD}>
              <option value="">{t('access.people.role.any')}</option>
              {[...new Set([...named, ...(asked.role === '' ? [] : [asked.role])])].map((role) => (
                <option key={role} value={role}>
                  {roleName(texts, role)}
                </option>
              ))}
            </select>
          </ListField>
          <ListField label={t('access.day')} className="basis-40">
            <input name="day" type="date" className={FIELD} />
          </ListField>
        </ListForm>
        {data && (data.times.length === 0 ? <Notice>{nothing}</Notice> : <TimesTable times={data.times} timeZone={data.timeZone} />)}
        <ListPages
          label={t('access.times.pages')}
          back={asked.after ? { text: t('inbox.list.first'), go: () => go({ ...asked, after: '' }) } : null}
          on={data?.next ? { text: t('agents.list.more'), go: () => go({ ...asked, after: data.next! }) } : null}
        />
      </section>
    </Page>
  )
}

function TimesTable({ times, timeZone }: { times: readonly RoleTime[]; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  const Reason = ({ text }: { text: string | null }) => (text === null ? null : <span className="block text-secondary">{t('access.reason', { reason: visible(text) })}</span>)
  return (
    <Table
      label={t('access.times')}
      columns={[
        { id: 'person', name: t('access.times.person'), className: 'w-[24%]' },
        { id: 'role', name: t('access.role'), className: 'w-[20%]' },
        { id: 'since', name: t('access.times.since'), className: 'w-[28%]' },
        { id: 'until', name: t('access.times.until') },
      ]}
    >
      {times.map((one, at) => (
        <Row key={`${one.person.id} ${one.role} ${one.source} ${one.since} ${one.until} ${at}`} data-role={one.role}>
          <RowName>
            <span className="block font-medium">{one.person.name === null ? t('access.times.gone') : visible(one.person.name)}</span>
            <span className="block text-secondary">{one.person.email === null ? null : visible(one.person.email)}</span>
          </RowName>
          <Cell of="role">{roleName(texts, one.role)}</Cell>
          <Cell of="since">
            {one.since === null ? t('access.times.unknown') : moment(one.since)}
            <span className="block text-secondary">{givenWords(texts, one)}</span>
            <Reason text={one.reason} />
          </Cell>
          <Cell of="until">
            {one.until === null ? <Pill tone="good">{t('access.times.now')}</Pill> : moment(one.until)}
            {one.until !== null && <span className="block text-secondary">{endWords(texts, one)}</span>}
            {one.until === null && one.untilDay !== null && <span className="block text-secondary">{t('access.times.planned', { day: dayIn(texts.language, one.untilDay) })}</span>}
            <Reason text={one.takenReason} />
          </Cell>
        </Row>
      ))}
    </Table>
  )
}
