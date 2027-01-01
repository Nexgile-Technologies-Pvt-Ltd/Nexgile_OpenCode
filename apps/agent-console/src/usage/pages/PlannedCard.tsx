/** Below the table: the reports that go out by themselves, when each one is due, to whom it goes and what became of the last one. An administrator makes and changes them here. */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { Changing } from '../../alerts/pages/AlertList.tsx'
import { withLateTexts } from '../../i18n/index.ts'
import { isWithoutSettings, NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Asked, Column } from '../asked.ts'
import { isReadable, lastIn, newDraft, type Planned, type PlannedOfArea, ruleOf, settingOf, titleIn, toIn, whatIn, whenIn, whoIn, whyIn } from '../planned.ts'
import type { PlannedFormProps } from './PlannedForm.tsx'

const EVERY_MS = 60_000
/** Large, and most people never open it. */
const FORM = { path: 'cost/planned', load: async () => (await withLateTexts(import('./PlannedForm.tsx'), 'alerts', 'changes', 'setting', 'usage')).PlannedForm }
/** Of those whom the last one did not reach. The record of the area has them all. */
const FIRST_PEOPLE = 5
/** In place of a name: the form for a new one. */
const NEW = ''

interface PlannedCardProps {
  area: AreaOfMe
  me: { id: string }
  /** What the page shows: a new report begins with it. */
  asked: Asked
  columns: readonly Column[] | null
}

export function PlannedCard({ area, me, asked, columns }: PlannedCardProps) {
  const { t } = useTexts()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  /** The name of the one that is open. Null: none. */
  const [open, setOpen] = useOpened<string | null>('planned report', null)
  const known = useAnswer('usage.planned', { params: { area: area.id } }, { every: EVERY_MS })
  const { data } = known
  const isAnything = data ? data.canChange || data.reports.length > 0 || isWithoutSettings(area) : area.roles.includes('administrator') || known.error !== null
  if (!isAnything) return null
  return (
    <section aria-labelledby={id} data-tour-at="planned-reports" className={`min-w-0 rounded-lg border bg-paper pb-4 ${open === null ? '' : 'lg:col-span-2'}`}>
      <h2 id={id} ref={heading} tabIndex={-1} className="px-4 pt-4 pb-2 text-label-lg font-semibold">
        {t('usage.plan.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {data &&
          (data.canChange ? (
            <Changeable area={area} me={me} data={data} asked={asked} columns={columns} open={open} setOpen={setOpen} refresh={() => void known.refresh()} toHeading={() => heading.current} />
          ) : (
            <>
              {(data.reports.length > 0 || !isWithoutSettings(area)) && <PlannedTable area={area.id} data={data} changing={null} open={null} onOpen={null} />}
              <div className="mt-3 px-4 empty:hidden"><NoSettingsHere area={area} /></div>
            </>
          ))}
      </KnownPart>
      <p className="mt-3 px-4 text-label text-secondary">
        {t('usage.plan.who')} {data?.locked && data.reports.length > 0 && t('usage.plan.locked')}
      </p>
    </section>
  )
}

interface ChangeableProps extends PlannedCardProps {
  data: PlannedOfArea
  open: string | null
  setOpen(open: string | null): void
  refresh(): void
  toHeading(): HTMLElement | null
}

function Changeable({ area, me, data, asked, columns, open, setOpen, refresh, toHeading }: ChangeableProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { shared, settings, proposals } = useSettings(area, me, refresh)
  const changing: Changing = { me: me.id, settings, proposals, at: shared.at, refresh: shared.refresh }
  /** What came of the last change. */
  const [said, setSaid] = useState<string | null>(null)
  const names = new Set(data.reports.map(({ report }) => settingOf(report)))
  const waiting = proposals.filter(({ name }) => name.startsWith(settingOf('')) && !names.has(name)).length
  const one = data.reports.find(({ report }) => report === open) ?? null
  const isGone = open !== null && open !== NEW && one === null
  useEffect(() => {
    // somebody has taken it away, or the page has heard of it before the answer to whoever did it here
    if (!isGone) return
    setOpen(null)
    setSaid(t('usage.plan.said.removed'))
    toHeading()?.focus()
  }, [isGone])
  const show = (next: string | null): void => {
    setSaid(null)
    setOpen(next)
  }
  return (
    <>
      {data.reports.length === 0 ? <p className="px-4 text-label text-secondary">{t('usage.plan.none')}</p> : <PlannedTable area={area.id} data={data} changing={changing} open={open} onOpen={show} />}
      {waiting > 0 && (
        <p className="mt-3 px-4 text-label">
          {t('usage.plan.waiting', { count: waiting })} <ToChanges area={area.id} />
        </p>
      )}
      <Said className="px-4 text-label empty:hidden">{said !== null && <p className="mt-3 font-medium">{said}</p>}</Said>
      {open === NEW || (one && isReadable(ruleOf(one))) ? (
        <OpenPage<PlannedFormProps>
          key={open}
          page={FORM}
          area={area}
          all={data}
          one={one}
          first={newDraft(asked, columns, { sendsMail: data.sendsMail, language })}
          changing={changing}
          close={() => {
            show(null)
            toHeading()?.focus()
          }}
          onDone={(words) => {
            setOpen(null)
            setSaid(words)
          }}
          toHeading={toHeading}
        />
      ) : (
        <div className="mt-3 px-4">
          <Button aria-label={t('usage.plan.new.named')} onClick={() => show(NEW)}>
            <span aria-hidden>+</span> {t('usage.plan.new')}
          </Button>
        </div>
      )}
    </>
  )
}

const ToChanges = ({ area }: { area: string }) => (
  <Link to={areaPath(area, 'changes')} className="underline underline-offset-2">
    {useTexts().t('alerts.toChanges')}
  </Link>
)

interface PlannedTableProps {
  area: string
  data: PlannedOfArea
  /** Null: this person changes none. */
  changing: Changing | null
  open: string | null
  onOpen: ((report: string) => void) | null
}

function PlannedTable({ area, data: { reports, timeZone }, changing, open, onOpen }: PlannedTableProps) {
  const { t } = useTexts()
  return (
    <Table
      label={t('usage.plan.title')}
      look="short"
      isInCard
      columns={[
        { id: 'what', name: t('usage.plan.column.what'), className: 'w-[38%]' },
        { id: 'when', name: t('usage.plan.column.when'), className: 'w-[29%]' },
        { id: 'to', name: t('usage.plan.column.to') },
      ]}
    >
      {reports.map((one) => (
        <OnePlanned key={one.report} area={area} one={one} timeZone={timeZone} changing={changing} isOpen={open === one.report} onOpen={one.locked ? null : onOpen} />
      ))}
    </Table>
  )
}

const Small = ({ children }: { children: ReactNode }) => <span className="block text-secondary">{children}</span>
const Bad = ({ children }: { children: ReactNode }) => <span className="mt-0.5 block font-medium text-destructive">{children}</span>

function OnePlanned({ area, one, timeZone, changing, isOpen, onOpen }: { area: string; one: Planned; timeZone: string; changing: Changing | null; isOpen: boolean; onOpen: ((report: string) => void) | null }) {
  const texts = useTexts()
  const { t, language } = texts
  const rule = ruleOf(one)
  const title = titleIn(texts, rule)
  const last = lastIn(texts, one, timeZone)
  const waits = changing?.proposals.some(({ name }) => name === settingOf(one.report)) ?? false
  const who = changing ? '' : whoIn(texts, rule)
  return (
    <Row data-report={one.report}>
      <RowName>
        {onOpen ? (
          <button type="button" aria-expanded={isOpen} className={`text-start underline underline-offset-2 hover:no-underline pointer-coarse:min-h-11 ${isOpen ? 'font-semibold' : 'font-medium'}`} onClick={() => onOpen(one.report)}>
            {title}
          </button>
        ) : (
          <span className="font-medium">{title}</span>
        )}
        <Small>{whatIn(texts, rule.what)}</Small>
        {one.isFailing ? (
          <Bad>
            {last ?? t('usage.plan.failing')}{' '}
            <Link to={areaPath(area, 'problems')} className="underline underline-offset-2">
              {t('alerts.to.problems')}
            </Link>
          </Bad>
        ) : (
          last !== null && <Small>{last}</Small>
        )}
        <Others one={one} timeZone={timeZone} />
        {waits && (
          <span id={waitsId(settingOf(one.report))} className="block text-secondary">
            {t('changes.waits')} <ToChanges area={area} />
          </span>
        )}
      </RowName>
      <Cell of="when">
        {whenIn(texts, rule)}
        <Small>{one.nextAt === null ? t('usage.plan.off') : t('usage.plan.next', { at: momentIn(language, Date.parse(one.nextAt), timeZone) })}</Small>
      </Cell>
      <Cell of="to">
        {toIn(texts, rule, one.people)}
        {who !== '' && <Small>{who}</Small>}
        {one.leftOut > 0 && <Bad>{t('usage.plan.leftOut', { count: one.leftOut })}</Bad>}
      </Cell>
    </Row>
  )
}

/** Those whom the last one did not reach, or not yet, and why. */
function Others({ one: { last }, timeZone }: { one: Planned; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const others = last?.others ?? []
  if (others.length === 0) return null
  return (
    <ul className="mt-1 list-disc ps-5 text-secondary">
      {others.slice(0, FIRST_PEOPLE).map(({ id, person, state, nextAt, code, status }) => {
        const why = code === null ? t('usage.plan.other.soon') : whyIn(texts, { code, status })
        const words = state === 'waits' && code !== null && nextAt !== null ? t('usage.plan.other.again', { why, at: momentIn(language, Date.parse(nextAt), timeZone) }) : why
        return (
          <li key={id} className="wrap-anywhere">
            {person === null ? words : t('usage.plan.other', { name: visible(person.name ?? person.id), why: words })}
          </li>
        )
      })}
      {others.length > FIRST_PEOPLE && <li>{t('usage.plan.other.more', { count: others.length - FIRST_PEOPLE })}</li>}
    </ul>
  )
}
