import { describe, expect, test } from 'bun:test'
import type { JudgeValues, PackageJudge } from '@nexgile/agent-spec/schema'
import type { FromLibrary } from '../library.ts'
import { programHere } from '../program-files.ts'

const judge = (values: JudgeValues | undefined, script = 'sums'): PackageJudge => ({ title: 'Sums are right', code: { language: 'python', script, ...(values && { values }) } }) as PackageJudge
const values = (mine: JudgeValues | undefined, before: JudgeValues | undefined, next: JudgeValues | undefined): JudgeValues | undefined =>
  programHere('sums', judge(next).code!, 'text', [], judge(mine), { theirs: judge(before) } as unknown as FromLibrary).code.values

describe('the own values of a judge of the library, when a project takes the next version', () => {
  test('stay when the project has set them, and follow the library when it has not', () => {
    expect(values({ tolerance: '0.05', words: ['a'] }, { tolerance: '0.01', words: ['a'] }, { tolerance: '0.02', words: ['a', 'b'] })).toEqual({ tolerance: '0.05', words: ['a', 'b'] })
  })

  test('stay when the project wrote a whole number in place of a text with a comma part, and the other way round', () => {
    expect(values({ tolerance: 1 }, { tolerance: '0.01' }, { tolerance: '0.02' })).toEqual({ tolerance: 1 })
    expect(values({ most: '2.5' }, { most: 3 }, { most: 4 })).toEqual({ most: '2.5' })
  })

  test('are those of the library when the value has become another sort of value, or is new, or is gone', () => {
    expect(values({ words: 'a' }, { words: 'b' }, { words: ['a', 'b'] })).toEqual({ words: ['a', 'b'] })
    expect(values({ strict: true }, { strict: false }, { strict: 'very' })).toEqual({ strict: 'very' })
    expect(values({ old: 5 }, { old: 1 }, { fresh: 1 })).toEqual({ fresh: 1 })
    expect(values({ old: 5 }, { old: 1 }, undefined)).toBeUndefined()
  })
})

describe('the name of the file', () => {
  const code = judge({}).code!
  test('stays the one that the project has, and never is one that another judge uses', () => {
    expect(programHere('sums', code, 'text', [], judge({}, 'bill-sums'), null)).toMatchObject({ code: { script: 'bill-sums' }, files: [['scripts/bill-sums.py', 'text']] })
    const files = [['scripts/sums.py', 'other text']] as const
    const made = programHere('sums', code, 'text', files, null, null)
    expect(made.code.script).not.toBe('sums')
    expect(made.files[0]![0]).toBe(`scripts/${made.code.script}.py`)
  })
})
