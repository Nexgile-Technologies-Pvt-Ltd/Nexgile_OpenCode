/** The budgets of an area: for whom, how much, what is used now and what happens at the end. A row opens to who has used what, what was given on top, and the ways to change it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { LookFor } from '@nexgile/ui/look-for'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { amountIn, type Budget, endIn, highestOf, isClosed, isOwn, limitIn, nameOf, ORDER, type Part, partsOf, shareSentences, stateOf, momentOfDay, subjectName, whenGivenEnds } from '../words.ts'
import { Bar } from './Bar.tsx'
import { type BudgetSettings, ChangeBudget, settingOf, TakeAway } from './BudgetDialogs.tsx'

/** Before somebody asks for the others. */
const FIRST_ROWS = 20

export interface BudgetListProps {
  area: AreaOfMe
  budgets: readonly Budget[]
  timeZone: string
  /** The address asks for this one: its row is open. */
  wanted: string | null
  /** Null: this person changes no budget. */
  settings: BudgetSettings | null
  /** Null: this person gives no more. */
  onPick: ((budget: string, subject: string) => void) | null
}

const COLUMNS = ['for', 'limit', 'in', 'used', 'end'] as const
const WIDTHS: Partial<Record<(typeof COLUMNS)[number], string>> = { for: '@2xl:w-3/12', used: '@2xl:w-3/12' }

export function BudgetList({ area, budgets, timeZone, wanted, settings, onPick }: BudgetListProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const [search, setSearch] = useState('')
  const [isAll, setAll] = useOpened('all', false)
  const [open, setOpen] = useState(wanted)
  useEffect(() => {
    if (wanted !== null) setOpen(wanted)
  }, [wanted])
  const isLong = budgets.length > FIRST_ROWS
  const words = lookedFor(search.trim())
  const named = budgets.map((budget) => ({ budget, name: nameOf(texts, budget, area.name) }))
  const found = named
    .filter(({ budget, name }) => words === '' || lookedFor(`${name} ${budget.packageTitle ?? ''} ${budget.id}`).includes(words))
    .toSorted((a, b) => ORDER.indexOf(a.budget.for) - ORDER.indexOf(b.budget.for) || a.name.localeCompare(b.name, language) || a.budget.id.localeCompare(b.budget.id))
  const first = isAll ? found : found.slice(0, FIRST_ROWS)
  // the one that the address asks for is there, however many stand before it
  const asked = first.some(({ budget }) => budget.id === wanted) ? undefined : found.find(({ budget }) => budget.id === wanted)
  const shown = asked ? [asked, ...first] : first
  useHeard(() => (words === '' ? '' : t('budgets.found', { count: found.length })), { when: words })
  return (
    <>
      {isLong && (
        <label className="mb-3 block max-w-xs text-label">
          <span className="mb-1 block text-secondary">{t('budgets.search')}</span>
          <LookFor value={search} onLook={setSearch} className={FIELD} />
        </label>
      )}
      {found.length === 0 ? (
        <p className="text-label">{t('budgets.found', { count: 0 })}</p>
      ) : (
        // where there is no room for four columns, such as on a phone, they stand below each other, and the roles say that it is a table all the same
        <div data-tour-at="budgets" className="@container overflow-hidden rounded-lg border bg-paper">
          <table role="table" aria-label={t('budgets.title')} className="w-full table-fixed border-collapse text-start text-label @max-2xl:block">
            <thead role="rowgroup" className="@max-2xl:sr-only">
              <tr role="row" className="text-secondary">
                {COLUMNS.map((column) => (
                  <th key={column} role="columnheader" scope="col" className={`px-3 py-2 text-start font-normal ${WIDTHS[column] ?? ''}`}>
                    {t(`budgets.column.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup" className="@max-2xl:block">
              {shown.map(({ budget, name }) => (
                <Row key={budget.id} area={area} budget={budget} name={name} id={`${id}-${budget.id}`} isOpen={open === budget.id} onOpen={setOpen} timeZone={timeZone} settings={settings} onPick={onPick} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length < found.length && (
        <Button className="mt-3" onClick={() => setAll(true)}>
          {t('budgets.all', { count: found.length })}
        </Button>
      )}
    </>
  )
}

interface RowProps extends Pick<BudgetListProps, 'area' | 'timeZone' | 'settings' | 'onPick'> {
  budget: Budget
  name: string
  /** Of what the open row shows. */
  id: string
  isOpen: boolean
  onOpen(budget: string | null): void
}

/** A part of its own: between two of a thousand rows the browser takes the next letter that somebody types. */
function Row({ area, budget, name, id, isOpen, onOpen, timeZone, settings, onPick }: RowProps) {
  const texts = useTexts()
  const { t } = texts
  const part = highestOf(budget)
  const limit = part?.subject === null ? part.limit : (budget.each?.limit ?? budget.limit)
  const isShut = isClosed({ limit })
  const isStopped = budget.atEnd !== 'warn' && partsOf(budget).some(({ hasNothingFree }) => hasNothingFree)
  return (
    <>
      <tr role="row" data-budget={budget.id} className="border-t border-subtle first:border-t-0 align-top @max-2xl:block @max-2xl:px-3 @max-2xl:py-3">
        <th role="rowheader" scope="row" className={`px-3 py-3 text-start font-normal @max-2xl:block @max-2xl:p-0 ${CELL}`}>
          <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => onOpen(isOpen ? null : budget.id)} className="inline-flex min-h-6 max-w-full items-baseline gap-1.5 text-start font-medium underline-offset-2 hover:underline pointer-coarse:min-h-11 pointer-coarse:items-center">
            <span aria-hidden className={`w-2 shrink-0 text-center text-secondary motion-safe:transition-transform ${isOpen ? 'rotate-90' : ''}`}>
              ›
            </span>
            <span className="min-w-0 wrap-anywhere">{name}</span>
          </button>
          {budget.for === 'agent' && <span className="block ps-3.5 text-secondary wrap-anywhere">{visible(budget.packageTitle ?? budget.package ?? '')}</span>}
        </th>
        <td role="cell" className={`px-3 py-3 @max-2xl:block @max-2xl:p-0 @max-2xl:ps-3.5 ${CELL}`}>{amountIn(texts, budget.what, limit)}</td>
        <td role="cell" className={`px-3 py-3 @max-2xl:block @max-2xl:p-0 @max-2xl:ps-3.5 ${CELL}`}>{t(`budgets.in.${budget.per}`)}</td>
        <td role="cell" className={`px-3 py-3 @max-2xl:block @max-2xl:px-0 @max-2xl:py-1.5 @max-2xl:ps-3.5 ${CELL}`}>
          {isShut ? (
            <Pill>{t('budgets.closed')}</Pill>
          ) : (
            <>
              <Bar part={part} />
              <span className={`mt-1 block wrap-anywhere ${isStopped ? 'font-medium text-destructive' : 'text-secondary'}`}>{stateOf(texts, budget, timeZone)}</span>
            </>
          )}
        </td>
        <td role="cell" className={`px-3 py-3 wrap-anywhere @max-2xl:block @max-2xl:p-0 @max-2xl:ps-3.5 ${CELL}`}>
          <span className="@2xl:hidden text-secondary">{t('budgets.column.end')}: </span>
          {isShut && budget.says !== null ? t('runs.quoted', { text: visible(budget.says) }) : endIn(texts, budget)}
        </td>
      </tr>
      {isOpen && (
        <tr role="row" className="@max-2xl:block">
          <td role="cell" colSpan={COLUMNS.length} id={id} className="px-3 pt-0 pb-4 @max-2xl:block @2xl:ps-6.5">
            <Depth area={area} budget={budget} timeZone={timeZone} settings={settings} onPick={onPick} />
          </td>
        </tr>
      )}
    </>
  )
}

/** The line below a row is the one of the row that is open, and on a phone the row has it as a whole. */
const CELL = 'border-b-0'

function Depth({ area, budget, timeZone, settings, onPick }: { budget: Budget } & Pick<BudgetListProps, 'area' | 'timeZone' | 'settings' | 'onPick'>) {
  const texts = useTexts()
  const { t } = texts
  const parts = partsOf(budget)
  const setting = settings?.settings.find(({ name }) => name === settingOf(budget.id))
  const waits = settings?.proposals.some(({ name }) => name === settingOf(budget.id)) ?? false
  const amount = (value: string): string => amountIn(texts, budget.what, value)
  const guessed = parts.filter((part) => Number(part.guessed) > 0)
  const mayGive = onPick !== null && !budget.locked && !budget.twoPeople
  return (
    <div className="space-y-3">
      {budget.each !== null && (
        <div>
          <p className="text-secondary">{budget.each.unnamed > 0 ? t('budgets.each.unnamed', { count: budget.each.count }) : budget.each.count > parts.length ? t('budgets.each.first', { count: budget.each.count, shown: parts.length }) : t(`budgets.each.${budget.for as 'person' | 'access_key'}`, { count: budget.each.count })}</p>
          {parts.length > 0 && (
            <ul className="mt-1 divide-y divide-subtle">
              {parts.map((part) => (
                <OnePart key={part.subject!.id} budget={budget} part={part}>
                  {mayGive && (
                    <Button aria-label={t('budgets.give.to', { name: subjectName(texts, part) })} onClick={() => onPick(budget.id, part.subject!.id)}>
                      {t('budgets.give')}
                    </Button>
                  )}
                </OnePart>
              ))}
            </ul>
          )}
        </div>
      )}
      {budget.says !== null && !isClosed(budget) && <p className="wrap-anywhere">{t('budgets.saysTo', { text: visible(budget.says) })}</p>}
      {budget.asks === 'calls' && <p className="text-secondary">{t('budgets.asksCalls')}</p>}
      {budget.more !== null && <p>{t('budgets.more.unit', { amount: amount(budget.more.amount), until: whenGivenEnds(texts, budget, budget.more, timeZone) })}</p>}
      {budget.all !== null && <p className="empty:hidden">{shareSentences(texts, budget, budget.all).join(' ')}</p>}
      {budget.timeZone !== null && <p className="text-secondary">{t('budgets.zone', { zone: budget.timeZone })}</p>}
      {parts.map((part) => (
        <Given key={part.subject?.id ?? ''} budget={budget} part={part} timeZone={timeZone} />
      ))}
      {guessed.length > 0 && <p>{t('budgets.guessed', { amount: guessed.map((part) => (part.subject === null ? amount(part.guessed) : t('budgets.highest.of', { name: subjectName(texts, part), amount: amount(part.guessed) }))).join(', ') })}</p>}
      {budget.locked && <p className="text-secondary">{t(budget.for === 'unit' ? 'budgets.locked.unit' : 'budgets.locked')}</p>}
      {!budget.locked && setting?.from === 'file' && <p className="text-secondary">{t('budgets.ofFile')}</p>}
      {waits && settings && (
        <p id={waitsId(settingOf(budget.id))}>
          {t('changes.waits')}{' '}
          <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
            {t('budgets.toChanges')}
          </Link>
        </p>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {mayGive && budget.each === null && (
          <Button aria-label={t('budgets.give.to', { name: nameOf(texts, budget, area.name) })} onClick={() => onPick(budget.id, '')}>
            {t('budgets.give')}
          </Button>
        )}
        {settings && setting && isOwn(budget) && !budget.locked && <ChangeBudget area={area} budget={budget} setting={setting} rest={settings} />}
        {settings && setting?.from === 'console' && isOwn(budget) && !budget.locked && <TakeAway area={area} budget={budget} setting={setting} rest={settings} />}
      </div>
    </div>
  )
}

function OnePart({ budget, part, children }: { budget: Budget; part: Part; children: ReactNode }) {
  const texts = useTexts()
  const { t } = texts
  const said = [t('budgets.usedOf', { used: amountIn(texts, budget.what, part.used), limit: limitIn(texts, budget, part.limit) }), ...(part.waiting > 0 ? [t('budgets.waiting', { count: part.waiting })] : []), ...(part.paused > 0 ? [t('budgets.paused', { count: part.paused })] : [])]
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <span className="min-w-0 flex-1 basis-40 wrap-anywhere">{subjectName(texts, part)}</span>
      <span className="min-w-0 flex-1 basis-40">
        <Bar part={part} />
        <span className={`mt-1 block ${part.hasNothingFree && budget.atEnd !== 'warn' ? 'font-medium text-destructive' : 'text-secondary'}`}>{said.join(' · ')}</span>
      </span>
      {children}
    </li>
  )
}

/** What somebody gave on top, until when, and why. */
function Given({ budget, part: { given, subject }, timeZone }: { budget: Budget; part: Part; timeZone: string }) {
  const texts = useTexts()
  const { t } = texts
  if (given.length === 0) return null
  return (
    <ul className="list-disc space-y-1 ps-5">
      {given.map((one) => (
        <li key={one.id} className="wrap-anywhere">
          {t(subject === null || one.forAll ? 'budgets.given' : 'budgets.given.one', { amount: amountIn(texts, budget.what, one.amount), who: one.by.name === null ? t('shell.somebody') : visible(one.by.name), at: momentOfDay(texts, one.at, timeZone), reason: visible(one.reason), until: whenGivenEnds(texts, budget, one, timeZone), ...(subject !== null && { name: subjectName(texts, { subject }) }) })}
        </li>
      ))}
    </ul>
  )
}
