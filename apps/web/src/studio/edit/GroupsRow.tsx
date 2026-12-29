/**
 * "Groups of people are treated alike" of a test (SAF-8, docs/agents/fairness-tests.md): a switch, what is compared, and how many more runs that takes.
 * When somebody turns it on, the words of the person are taken from the case itself, so that nobody types what stands there already.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { casesOf, comparedIn, countRuns, personIn, READY } from '@nexgile/agent-spec/fairness'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { AlikeSchema, READY_GROUPS, type AgentPackage, type Json, type PackageTest } from '@nexgile/agent-spec/schema'
import { formatList, formatNumber } from '../../format'
import { FOCUS } from '../changes/parts'
import { SwitchRow } from './SwitchRow'

export interface GroupsRowProps {
  /** What stands in the file. Undefined: nothing. */
  value: Json | undefined
  /** The tests of the package, which are the cases. */
  tests: AgentPackage['tests']
  /** The test itself, as far as it is written. */
  test: Partial<PackageTest>
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  hint?: string | null
  /** Without a value it is taken away. `path`: below it. */
  onSet(value: Json | undefined, path?: Array<string | number>): void
  /** The fields of the groups that the test has made itself, at this place of `compare`. */
  formOfGroups(index: number, title: string): ReactNode
  /** Its other fields. */
  children: ReactNode
}

/** What a person has who only turns the switch on: the ready groups that fit the words in the case. */
export function firstAlike(test: Partial<PackageTest>): { [field: string]: Json } {
  const person = personIn({ input: {}, ...test }) ?? {}
  const possible = READY_GROUPS.filter((id) => READY[id].needs.some((field) => person[field] !== undefined))
  const usual = possible.filter((id) => id === 'origin' || id === 'sex')
  // without a name in the case the form says what is missing
  return { person: Object.keys(person).length > 0 ? person : { name: '' }, compare: usual.length > 0 ? usual : possible.length > 0 ? possible : ['origin', 'sex'], cases: 'all' }
}

type Fields = { [field: string]: Json }
const isFields = (value: Json | undefined): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isReady = (one: Json): boolean => (READY_GROUPS as readonly Json[]).includes(one)

/** Two groups with nothing in them yet, about a word that the person has already. */
function ownGroups(compare: readonly Json[], person: Json | undefined): Fields {
  const taken = new Set(compare.flatMap((one) => (isFields(one) ? [one.id] : [one])))
  let id = 'groups'
  for (let number = 2; taken.has(id); number += 1) id = `groups-${number}`
  const word = isFields(person) ? (['address', ...Object.keys(person)].find((field) => person[field] !== undefined) ?? 'name') : 'name'
  return { id, title: '', groups: ['first', 'second'].map((group) => ({ id: group, title: '', people: [{ [word]: '' }] })) }
}

export function GroupsRow({ value, tests, test, disabled, problem, hint, onSet, formOfGroups, children }: GroupsRowProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const isOn = value !== undefined
  const read = AlikeSchema.safeParse(value)
  const known = test.id === undefined ? undefined : tests[test.id]
  const follows = (): string => {
    if (!read.success || !known) return t('studio.edit.groups.half')
    const mine = { ...known, expect: { ...known.expect, alike: read.data } }
    const [cases, runs] = [casesOf(tests, mine).length, countRuns(tests, mine)]
    return t('studio.edit.groups.follows', { compared: formatList(comparedIn(read.data).map(({ title }) => title)), cases: t('studio.edit.groups.cases', { count: cases, number: formatNumber(cases) }), runs: t('studio.edit.groups.runs', { count: runs, number: formatNumber(runs) }) })
  }
  const turn = (): void => {
    if (isOn) return onSet(undefined)
    const first = firstAlike(test)
    onSet(first)
    if ((first.person as { name?: string }).name === '') setIsOpen(true)
  }
  return (
    <SwitchRow
      name={t('studio.edit.groups')} about={isOn ? follows() : t('studio.edit.groups.about')} mark="groups" isOn={isOn} disabled={disabled} problem={problem} hint={hint} onTurn={turn}
      more={isOn ? { words: t('studio.edit.groups.choose'), label: t('studio.edit.groups.choose.label') } : null} isOpen={isOn && isOpen} onOpen={() => setIsOpen(!isOpen)}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <Compared value={isFields(value) ? value : {}} disabled={disabled} onSet={(compare) => onSet(compare, ['compare'])} formOfGroups={formOfGroups} />
        {children}
      </div>
    </SwitchRow>
  )
}

/** A box for each ready comparison, and below them the ones of the test's own. */
function Compared({ value, disabled, onSet, formOfGroups }: { value: Fields; disabled: boolean; onSet(compare: Json): void } & Pick<GroupsRowProps, 'formOfGroups'>) {
  const { t } = useTranslation()
  const id = useId()
  const add = useRef<HTMLButtonElement>(null)
  const compare = Array.isArray(value.compare) ? value.compare : []
  const turn = (one: Json) => onSet(compare.includes(one) ? compare.filter((other) => other !== one) : [...READY_GROUPS.filter((ready) => ready === one || compare.includes(ready)), ...compare.filter((other) => !isReady(other))])
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1 text-label-sm font-medium text-secondary">{t('studio.form.label.compare')}</legend>
      {READY_GROUPS.map((one) => (
        <label key={one} className="flex min-w-0 gap-2">
          <input type="checkbox" checked={compare.includes(one)} disabled={disabled} aria-describedby={`${id}-${one}`} onChange={() => turn(one)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-groups-ready={one} />
          <span className="min-w-0">
            <span className="block wrap-anywhere">{READY[one].title}</span>
            <span id={`${id}-${one}`} aria-hidden="true" className="block text-label-sm text-secondary wrap-anywhere">{READY[one].groups.map(({ title }) => title).join('; ')}</span>
          </span>
        </label>
      ))}
      {compare.map((one, index) => {
        if (isReady(one)) return null
        const title = (isFields(one) && typeof one.title === 'string' && one.title) || t('studio.form.way.groups.id')
        return (
          <div key={index} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2.5" data-groups-own={index}>
            <div className="flex min-w-0 items-center gap-2">
              <p dir="auto" className="min-w-0 flex-1 font-medium wrap-anywhere">{title}</p>
              {!disabled && (
                <button type="button" aria-label={t('studio.form.takeEntry', { name: title })} title={t('studio.form.takeEntry', { name: title })} onClick={() => { onSet(compare.filter((_, at) => at !== index)); focusSoon(() => add.current) }} className={`grid size-7 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground ${FOCUS}`}>
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </div>
            {formOfGroups(index, title)}
          </div>
        )
      })}
      {!disabled && (
        <button ref={add} type="button" onClick={({ detail }) => { if (detail < 2) onSet([...compare, ownGroups(compare, value.person)]) }} data-groups-add="" className={`inline-flex min-h-7 w-fit items-center gap-1 rounded-md border border-dashed border-[color:var(--border-control)] px-2 py-0.5 text-start text-label-sm hover:bg-fill-hover ${FOCUS}`}>
          <Plus aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.form.way.groups.id')}
        </button>
      )}
    </fieldset>
  )
}
