/** The order in which parts are on from the start, and the one line that says how far that has gone. A part that comes too early fails here. */
import { describe, expect, test } from 'bun:test'
import { AREA_PART_NAMES, AREA_PARTS, type AreaPart, GROUP_FROM_START, groupsFromStart, ON_FROM_THE_START, PART_FROM_START, partsFromStart, partsUnder, START_STEPS, STUDIO_GROUPS } from '../index.ts'

const partOf = (name: (typeof AREA_PART_NAMES)[number]): AreaPart => AREA_PARTS[name]
const inStep = (step: number): string[] => AREA_PART_NAMES.filter((name) => PART_FROM_START[name] === step)
const groupsIn = (step: number): string[] => Object.entries(GROUP_FROM_START).flatMap(([name, one]) => (one === step ? [name] : []))
const FIRST = { 1: '9.8.7', 2: null } as const
const BOTH = { 1: '9.8.7', 2: '9.9.0' } as const

test('every part of an area and every group of Studio has its line', () => {
  expect(Object.keys(PART_FROM_START).sort()).toEqual([...AREA_PART_NAMES])
  expect(Object.keys(GROUP_FROM_START).sort()).toEqual(Object.keys(STUDIO_GROUPS).sort())
})

describe('what comes in which step', () => {
  test('in the first one are the parts that need nothing, and send nothing away until an administrator names a place for it', () => {
    expect(inStep(1)).toEqual(['budgets', 'changes_overview', 'runs', 'schedules', 'settings', 'start_lists', 'tours', 'usage'])
    for (const name of AREA_PART_NAMES.filter((one) => PART_FROM_START[one] === 1)) {
      const { needs, leaves } = partOf(name)
      expect({ name, needs, isFirstAsked: leaves === undefined || (leaves.to === 'places' && leaves.what.en.startsWith('Nothing, until an administrator ') && leaves.what.de.startsWith('Nichts, bis ')) }).toEqual({ name, needs: undefined, isFirstAsked: true })
    }
    expect(groupsIn(1)).toEqual(['org', 'flw', 'lib'])
    for (const name of groupsIn(1)) expect({ name, needs: STUDIO_GROUPS[name as 'org'].needs, leaves: STUDIO_GROUPS[name as 'org'].leaves }).toEqual({ name, needs: undefined, leaves: undefined })
  })

  test('in the second one goes nothing further than to the models of the area, and nothing has to be set up', () => {
    expect(inStep(2)).toEqual(['answer_sources', 'chat', 'files', 'quality', 'questions'])
    for (const name of AREA_PART_NAMES.filter((one) => PART_FROM_START[one] === 2)) {
      expect({ name, to: partOf(name).leaves?.to }).toEqual({ name, to: 'models' })
      expect({ name, must: (partOf(name).needs ?? []).filter(({ must }) => must) }).toEqual({ name, must: [] })
    }
    expect(groupsIn(2)).toEqual(['cht', 'fil'])
    for (const name of groupsIn(2)) expect({ name, leaves: STUDIO_GROUPS[name as 'cht'].leaves, needs: STUDIO_GROUPS[name as 'cht'].needs }).toEqual({ name, leaves: undefined, needs: 'A Runtime that is connected with Studio' })
  })

  test('none of them was tried with a made-up service alone', () => {
    for (const name of AREA_PART_NAMES) if (typeof PART_FROM_START[name] === 'number') expect({ name, is: partOf(name).tried.with === 'made_up' }).toEqual({ name, is: false })
    for (const [name, step] of Object.entries(GROUP_FROM_START)) if (typeof step === 'number') expect({ name, is: STUDIO_GROUPS[name as 'org'].tried.with === 'made_up' }).toEqual({ name, is: false })
  })

  test('no part comes before one that it stands on, so an area never begins with one that does nothing', () => {
    for (const name of AREA_PART_NAMES) {
      const step = PART_FROM_START[name]
      if (typeof step === 'number') for (const under of partsUnder(name)) expect({ name, under, isLater: typeof PART_FROM_START[under] !== 'number' || (PART_FROM_START[under] as number) > step }).toEqual({ name, under, isLater: false })
    }
  })

  test('what comes later says what has to happen first, in both languages of the Console', () => {
    const [parts, groups] = [Object.entries(PART_FROM_START), Object.entries(GROUP_FROM_START)]
    const texts = [...parts.flatMap(([name, one]) => (typeof one === 'number' ? [] : [[`${name}.en`, one.what.en], [`${name}.de`, one.what.de]])), ...groups.flatMap(([name, one]) => (typeof one === 'number' ? [] : [[name, one.what]]))]
    // the Console and the guide put them behind a word, without a full stop
    for (const [name, text] of texts) expect({ name, isText: /^\p{Lu}.{15,}[^.\s]$/u.test(text!) }).toEqual({ name, isText: true })
  })
})

describe('the one line', () => {
  test('today nothing is on by itself in a new area or a new organisation', () => {
    expect(ON_FROM_THE_START).toEqual({ 1: null, 2: null })
    expect([partsFromStart(), groupsFromStart()]).toEqual([[], []])
  })

  test('with the first step they begin with its parts, and with both steps with those of both', () => {
    expect([partsFromStart(FIRST), groupsFromStart(FIRST)] as unknown).toEqual([inStep(1), groupsIn(1).toSorted()])
    expect([partsFromStart(BOTH), groupsFromStart(BOTH)] as unknown).toEqual([[...inStep(1), ...inStep(2)].sort(), [...groupsIn(1), ...groupsIn(2)].sort()])
  })

  test('a step is never on before the one that comes first, and never without its release', () => {
    for (const step of START_STEPS) {
      const release = ON_FROM_THE_START[step]
      if (release === null) continue
      expect(release).toMatch(/^\d+\.\d+\.\d+$/)
      for (const before of START_STEPS) if (before < step) expect({ step, before, release: ON_FROM_THE_START[before] }).not.toEqual({ step, before, release: null })
    }
  })
})
