/**
 * `areas/<area>/evidence`: what the record of the area shows for the rules of a standard, for whoever checks it (GRD-1): how often something happened in a time,
 * what was not as the rule says, with its run, and who changed what. Studio counts for the whole organisation and links here (docs/agents/rules-for-laws.md).
 */
import { addressOf } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { timesIn } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type Asked, askedOf, type Changed, type Counted, type Exception, type ExceptionKind, EXCEPTIONS, type Group, GROUPS, MOST_DAYS, pathOfKind, pathToEvidence, timeQuery, wrongTime } from '../asked.ts'
import { byWords, changeWords, exceptionWords } from '../words.ts'

/** To count a year takes the database a moment, and nobody watches these numbers. */
const EVERY_MS = 60_000
const PAGE = 50
const LINK = 'underline underline-offset-2 hover:no-underline'
const [EXCEPTIONS_ID, CHANGES_ID] = ['evidence-exceptions', 'evidence-changes']

export function EvidencePage({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  const wrong = wrongTime(asked)
  return (
    <Page title={t('evidence.title')}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('evidence.explained')}</p>
      {wrong === null ? (
        <OfTime area={area} asked={asked} />
      ) : (
        <>
          <TimeForm area={area} asked={asked} found={null} />
          <Notice kind="bad" data-wrong-time={wrong}>{wrong === 'order' ? t('evidence.wrong.order') : t('evidence.wrong.long', { days: String(MOST_DAYS) })}</Notice>
        </>
      )}
    </Page>
  )
}

/** The fields show the time of the answer when the address names none. */
function TimeForm({ area, asked, found }: { area: AreaOfMe; asked: Pick<Asked, 'from' | 'to'>; found: { from: string; to: string } | null }) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <ListForm
      values={{ from: asked.from || (found?.from ?? ''), to: asked.to || (found?.to ?? '') }}
      from=""
      found={null}
      send={t('evidence.show')}
      onSend={({ from = '', to = '' }) => address.go(pathToEvidence(area.id, { from, to }))}
    >
      <ListField label={t('evidence.from')} className="basis-40">
        <input name="from" type="date" required className={FIELD} />
      </ListField>
      <ListField label={t('evidence.to')} className="basis-40">
        <input name="to" type="date" required className={FIELD} />
      </ListField>
    </ListForm>
  )
}

function OfTime({ area, asked }: { area: AreaOfMe; asked: Asked }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const known = useAnswer('evidence.get', { params: { area: area.id }, query: timeQuery(asked) }, { every: EVERY_MS })
  const { data } = known
  useHeard(() => (data ? t('evidence.shown', { from: dayIn(language, data.from), to: dayIn(language, data.to) }) : null), { when: `${asked.from} ${asked.to}` })
  const time = data ? { from: data.from, to: data.to } : null
  return (
    <>
      <TimeForm area={area} asked={asked} found={time} />
      <KnownPart known={known}>
        {data && time && (
          <div className="grid max-w-6xl gap-8">
            <Counts area={area} asked={asked} time={time} counts={data.counts} />
            <section aria-labelledby="evidence-files" className="max-w-3xl">
              <h2 id="evidence-files" className="mb-1 text-title">{t('evidence.files')}</h2>
              <p className="mb-3 text-label text-secondary">{t('evidence.files.more')}</p>
              <ButtonLink href={address.base + addressOf('evidence.files', { area: area.id }, { ...time, language, separator: separatorFor(language) })} download>
                {t('evidence.files.save')}
              </ButtonLink>
            </section>
            <Exceptions area={area} asked={asked} time={time} timeZone={data.timeZone} />
            <Changes area={area} asked={asked} time={time} timeZone={data.timeZone} />
            <p className="text-label text-secondary">{t('evidence.zone', { zone: data.timeZone })}</p>
          </div>
        )}
      </KnownPart>
    </>
  )
}

/** The heading of the list below has the focus, because the link to it stands far above. */
const focusOn = (id: string) => () => setTimeout(() => document.getElementById(id)?.focus())

/** What a part of the page asks for: what the address names, and the time of the answer. A link of this page names no time that the address did not, else the page would load again. */
interface PartProps {
  area: AreaOfMe
  asked: Asked
  time: { from: string; to: string }
}

function Counts({ area, asked, time, counts }: PartProps & { counts: readonly Counted[] }) {
  const { t, language } = useTexts()
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  return (
    <section aria-labelledby="evidence-counts">
      <h2 id="evidence-counts" className="mb-1 text-title">{t('evidence.counts')}</h2>
      <p className="mb-3 max-w-3xl text-label text-secondary">{t('evidence.counts.more')}</p>
      <Table
        label={t('evidence.counts')}
        look="short"
        columns={[{ id: 'kind', name: t('evidence.kind'), className: 'w-[50%]' }, { id: 'count', name: t('evidence.count') }, { id: 'exceptions', name: t('evidence.exceptions') }]}
      >
        {counts.map(({ kind, count, exceptions }) => {
          const to = count === 0 ? null : pathOfKind(area.id, kind, asked, time)
          const isBelow = GROUPS.some((one) => one === kind)
          const name = t(`evidence.kind.${kind}`)
          return (
            <Row key={kind} data-kind={kind}>
              <RowName>{to === null ? name : <Link to={to} onClick={isBelow ? focusOn(CHANGES_ID) : undefined} className={LINK}>{name}</Link>}</RowName>
              <Cell of="count">{number(count)}</Cell>
              <Cell of="exceptions">
                {exceptions === null ? (
                  <span className="text-secondary">{t('evidence.exceptions.never')}</span>
                ) : exceptions === 0 ? (
                  t('evidence.exceptions.none')
                ) : (
                  <Link to={pathToEvidence(area.id, { from: asked.from, to: asked.to, kind: kind as ExceptionKind })} onClick={focusOn(EXCEPTIONS_ID)} className={`font-semibold ${LINK}`}>
                    {t('evidence.exceptions.some', { count: exceptions })}
                  </Link>
                )}
              </Cell>
            </Row>
          )
        })}
      </Table>
    </section>
  )
}

interface ListProps extends PartProps {
  timeZone: string
}

function Exceptions({ area, asked, time, timeZone }: ListProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const { kind, before } = asked
  const known = useAnswer('evidence.exceptions', { params: { area: area.id }, query: { ...time, ...(kind && { kind }), ...(before && { before }), limit: PAGE } }, { every: EVERY_MS })
  const go = (to: Partial<Asked>): void => address.go(pathToEvidence(area.id, { ...asked, ...to }))
  const times = timesIn(language, timeZone, `${time.from}T00:00:00Z`, `${time.to}T23:59:59Z`)
  const list: readonly Exception[] = known.data?.exceptions ?? []
  const nothing = nothingOn(t, before, t('evidence.exceptions.nothing'))
  return (
    <section aria-labelledby={EXCEPTIONS_ID}>
      <h2 id={EXCEPTIONS_ID} tabIndex={-1} className="mb-1 text-title">{t('evidence.exceptions.title')}</h2>
      <p className="mb-3 max-w-3xl text-label text-secondary">{t('evidence.exceptions.more')}</p>
      <ListForm of={EXCEPTIONS_ID} values={{ kind }} from={before} found={known.data ? { count: list.length, hasMore: known.data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(to) => go({ kind: to.kind as ExceptionKind | '', before: '' })}>
        <ListField label={t('evidence.kind')} className="min-w-0 basis-72 max-sm:basis-full">
          <select name="kind" className={FIELD}>
            <option value="">{t('evidence.all')}</option>
            {EXCEPTIONS.map((one) => (
              <option key={one} value={one}>
                {t(`evidence.kind.${one}`)}
              </option>
            ))}
          </select>
        </ListField>
      </ListForm>
      <KnownPart known={known} isSecond>
        {list.length === 0 ? (
          <Notice>{nothing}</Notice>
        ) : (
          <Table label={t('evidence.exceptions.title')} look="short" columns={[{ id: 'what', name: t('evidence.what'), className: 'w-[50%]' }, { id: 'at', name: t('evidence.when') }, { id: 'where', name: t('evidence.where') }]}>
            {list.map((one, at) => (
              <Row key={`${one.kind} ${one.at} ${one.run?.id} ${one.number} ${at}`} data-exception={one.kind}>
                <RowName>{exceptionWords(texts, one)}</RowName>
                <Cell of="at">{times.moment(one.at)}</Cell>
                <Cell of="where">
                  {one.run ? (
                    <Link to={areaPath(area.id, 'runs', one.run.id)} className={LINK}>
                      {t('evidence.run', { name: visible(one.run.subject ?? one.run.caseKey) })}
                    </Link>
                  ) : (
                    one.number === null && t('evidence.nowhere')
                  )}
                  {one.number !== null && <span className={`${one.run ? 'block ' : ''}text-secondary`}>{t('evidence.entry', { number: String(one.number) })}</span>}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
        <ListPages
          label={t('evidence.exceptions.pages')}
          back={before ? { text: t('evidence.newest'), go: () => go({ before: '' }) } : null}
          on={known.data?.next ? { text: t('agents.list.more'), go: () => go({ before: known.data!.next! }) } : null}
        />
      </KnownPart>
    </section>
  )
}

function Changes({ area, asked, time, timeZone }: ListProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const { group, changesBefore: before } = asked
  const known = useAnswer('evidence.changes', { params: { area: area.id }, query: { ...time, ...(group && { group }), ...(before && { before }), limit: PAGE } }, { every: EVERY_MS })
  const go = (to: Partial<Asked>): void => address.go(pathToEvidence(area.id, { ...asked, ...to }))
  const times = timesIn(language, timeZone, `${time.from}T00:00:00Z`, `${time.to}T23:59:59Z`)
  const list: readonly Changed[] = known.data?.changes ?? []
  const nothing = nothingOn(t, before, t('evidence.changes.nothing'))
  useHeard(() => (known.data ? (list.length === 0 ? nothing : t(`shell.list.${before === '' ? 'shows' : 'goesOn'}${known.data.next === null ? '' : '.more'}`, { count: list.length })) : null), { when: `${group} ${before}` })
  return (
    <section aria-labelledby={CHANGES_ID}>
      <h2 id={CHANGES_ID} tabIndex={-1} className="mb-1 text-title">{t('evidence.changes.title')}</h2>
      <p className="mb-3 max-w-3xl text-label text-secondary">
        {t('evidence.changes.more')}{' '}
        <Link to={areaPath(area.id, 'access', 'roles')} className={LINK}>{t('evidence.changes.roles')}</Link>
      </p>
      <div className="mb-3">
        <Segments<Group | ''>
          label={t('evidence.changes.of')}
          field="group"
          options={[{ id: '', name: t('evidence.all') }, ...GROUPS.filter((id) => id !== 'help' || area.sees.help).map((id) => ({ id, name: t(`evidence.group.${id}`) }))]}
          chosen={group}
          onChoose={(id) => go({ group: id, changesBefore: '' })}
        />
      </div>
      <KnownPart known={known} isSecond>
        {list.length === 0 ? (
          <Notice>{nothing}</Notice>
        ) : (
          <Table label={t('evidence.changes.title')} look="few" columns={[{ id: 'what', name: t('evidence.what'), className: 'w-[38%]' }, { id: 'at', name: t('evidence.when'), className: 'w-[18%]' }, { id: 'who', name: t('evidence.who'), className: 'w-[18%]' }, { id: 'why', name: t('evidence.why') }]}>
            {list.map((one) => (
              <Row key={one.number} data-change={one.kind}>
                <RowName>
                  {one.kind === 'setting' && one.more !== null && area.features?.includes('settings') ? <Link to={areaPath(area.id, 'changes', one.more)} className={LINK}>{changeWords(texts, one)}</Link> : changeWords(texts, one)}
                  <span className="block text-secondary">{t('evidence.entry', { number: String(one.number) })}</span>
                </RowName>
                <Cell of="at">{times.moment(one.at)}</Cell>
                <Cell of="who">{byWords(texts, one.by)}</Cell>
                <Cell of="why">{one.reason === null ? <span className="text-secondary">{t('evidence.noReason')}</span> : visible(one.reason)}</Cell>
              </Row>
            ))}
          </Table>
        )}
        <ListPages
          label={t('evidence.changes.pages')}
          back={before ? { text: t('evidence.newest'), go: () => go({ changesBefore: '' }) } : null}
          on={known.data?.next ? { text: t('agents.list.more'), go: () => go({ changesBefore: known.data!.next! }) } : null}
        />
      </KnownPart>
    </section>
  )
}
