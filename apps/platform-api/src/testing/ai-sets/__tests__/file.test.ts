/** DSI-7: the files of a test set and of its runs, read without a database (docs/specs/ai-features.md). */
import { describe, expect, test } from 'bun:test'
import { AI_TEST_LIMITS } from '@nexgile/platform-client'
import { AiFileRefused, changesOf, csvOfCases, groupsOf, readAiCases, readAiRun, readAiTable, type AiCase } from '../file.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const same = (text: string) => ({ text, personal: false })
const cases = async (text: string, clean: Parameters<typeof readAiCases>[1] = same) => readAiCases(readAiTable(bytes(text), undefined, 'cases'), clean)
const run = (text: string, groups: string[]) => readAiRun(readAiTable(bytes(text), undefined, 'run'), groups)
const faultOf = async (work: () => unknown) => {
  try {
    await work()
  } catch (err) {
    if (err instanceof AiFileRefused) return { fault: err.fault, ...err.at }
    throw err
  }
  return null
}

describe('the cases of a test set', () => {
  test('a file with its columns in any order, in English, German or French', async () => {
    const wanted = [
      { group: 'Refunds', input: 'Where is my money?', expected: 'It takes 5 days.', rules: '' },
      { group: 'Orders', input: 'Cancel it', expected: '', rules: 'Asks for the order number' },
    ]
    for (const head of ['Group,Input,Expected,Rules', 'Gruppe;Eingabe;Erwartet;Regeln'.replaceAll(';', ','), 'Groupe,Question,Réponse attendue,Critères']) {
      const read = await cases(`${head}\nRefunds,Where is my money?,It takes 5 days.,\nOrders,Cancel it,,Asks for the order number\n`)
      expect(read.cases).toEqual(wanted)
      expect([read.problems, read.hidden, read.personal, read.ignored]).toEqual([[], 0, 0, []])
    }
  })

  test('keeps other scripts, quotes and lines of a cell, and names the columns that it does not read', async () => {
    const read = await cases('input,note,expected\n"配送はいつですか？\r\n注文 12",x,"Er sagt: ""morgen"""\n')
    expect(read.cases).toEqual([{ group: '', input: '配送はいつですか？\n注文 12', expected: 'Er sagt: "morgen"', rules: '' }])
    expect(read.ignored).toEqual(['note'])
  })

  test('a row that cannot be read is left out and named by its number, and the others stay', async () => {
    const long = 'x'.repeat(AI_TEST_LIMITS.textChars + 1)
    const read = await cases(`input,expected,group\nGood,yes,\n,no input,\nNo answer,,\n${long},yes,\nLong group,yes,${'g'.repeat(AI_TEST_LIMITS.groupChars + 1)}\n,,\nLast,yes,\n`)
    expect(read.cases.map((c) => c.input)).toEqual(['Good', 'Last'])
    expect(read.problems).toEqual([
      { row: 3, problem: 'input_missing', column: 'input' },
      { row: 4, problem: 'answer_missing', column: 'expected' },
      { row: 5, problem: 'too_long', column: 'input', max: AI_TEST_LIMITS.textChars },
      { row: 6, problem: 'group_too_long', column: 'group', max: AI_TEST_LIMITS.groupChars },
    ])
  })

  test('what may not be stored is hidden, asked about, or leaves the case out', async () => {
    const clean = (text: string) => (text.includes('refuse') ? null : { text: text.replace('secret', '[hidden]'), personal: text.includes('person') })
    const read = await cases('input,expected\nmy secret,secret answer\nabout a person,yes\nplease refuse,yes\n', clean)
    expect(read.cases).toEqual([
      { group: '', input: 'my [hidden]', expected: '[hidden] answer', rules: '' },
      { group: '', input: 'about a person', expected: 'yes', rules: '' },
    ])
    expect([read.hidden, read.personal, read.personalRows]).toEqual([2, 1, [3]])
    expect(read.problems).toEqual([{ row: 4, problem: 'personal_data', column: 'input' }])
  })

  test('refuses a file without the columns, without cases, and one that is too large', async () => {
    expect(await faultOf(() => cases('question number,expected\n1,yes\n'))).toMatchObject({ fault: 'column_missing', columns: ['input'] })
    expect(await faultOf(() => cases('input,group\nhello,a\n'))).toMatchObject({ fault: 'column_missing', columns: ['expected', 'rules'] })
    expect(await faultOf(() => cases('input,expected\n'))).toMatchObject({ fault: 'no_rows' })
    expect(await faultOf(() => cases('input,expected\nhello,\n'))).toMatchObject({ fault: 'no_cases', count: 1, problems: [{ row: 2, problem: 'answer_missing' }] })
    expect((await faultOf(() => cases('')))?.fault).toBeDefined()
    const rows = Array.from({ length: AI_TEST_LIMITS.cases + 1 }, (_, i) => `q${i},a`).join('\n')
    expect(await faultOf(() => cases(`input,expected\n${rows}\n`))).toEqual({ fault: 'too_many_rows', count: AI_TEST_LIMITS.cases + 1, max: AI_TEST_LIMITS.cases })
    const groups = Array.from({ length: AI_TEST_LIMITS.groups + 1 }, (_, i) => `q${i},a,g${i}`).join('\n')
    expect(await faultOf(() => cases(`input,expected,group\n${groups}\n`))).toEqual({ fault: 'too_many_groups', count: AI_TEST_LIMITS.groups + 1, max: AI_TEST_LIMITS.groups })
    expect(await faultOf(() => readAiTable(new Uint8Array(AI_TEST_LIMITS.fileBytes + 1), undefined, 'cases'))).toMatchObject({ fault: 'too_large' })
  })

  test('5,000 cases are read, and what is downloaded reads back as it was', async () => {
    const many: AiCase[] = Array.from({ length: AI_TEST_LIMITS.cases }, (_, i) => ({ group: i % 2 ? 'odd' : '', input: `Question ${i}`, expected: `Answer, "${i}"`, rules: '' }))
    many[0] = { group: '=group', input: '=1+1', expected: '-5', rules: '@all' }
    const csv = csvOfCases(many)
    expect(csv.split('\r\n').slice(0, 2)).toEqual(['\uFEFFcase,group,input,expected,rules', "1,'=group,'=1+1,-5,'@all"])
    const read = await cases(csv)
    expect(read.cases).toEqual(many)
    expect(read.ignored).toEqual([])
  })
})

test('the groups of the cases, in the order they come', () => {
  expect(groupsOf([{ group: 'b' }, { group: '' }, { group: 'b' }])).toEqual([
    { group: 'b', cases: 2 },
    { group: '', cases: 1 },
  ])
})

describe('what another version changes', () => {
  const c = (input: string, expected = 'yes', group = ''): AiCase => ({ input, expected, rules: '', group })
  test('a new input is added, another answer or group is a change, and a missing input is gone', () => {
    expect(changesOf([c('a'), c('b'), c('c')], [c('a'), c('b', 'no'), c('d')])).toEqual({ added: 1, changed: 1, gone: 1 })
    expect(changesOf([c('a')], [c('a', 'yes', 'g')])).toEqual({ added: 0, changed: 1, gone: 0 })
    expect(changesOf([c('a'), c('b')], [c('b'), c('a')])).toEqual({ added: 0, changed: 0, gone: 0 })
  })
  test('an input that stands there twice', () => {
    expect(changesOf([c('a', '1'), c('a', '2')], [c('a', '2'), c('a', '3')])).toEqual({ added: 0, changed: 1, gone: 0 })
    expect(changesOf([c('a')], [c('a'), c('a')])).toEqual({ added: 1, changed: 0, gone: 0 })
    expect(changesOf([c('a'), c('a')], [c('a')])).toEqual({ added: 0, changed: 0, gone: 1 })
  })
})

describe('a run by case', () => {
  const groups = ['Refunds', 'Refunds', 'Orders', '']

  test('counts each group, and what the file does not say is null', () => {
    const read = run('case,result\n1,right\n2,wrong\n3,right\n4,wrong\n', groups)
    expect(read.groups).toEqual([
      { group: 'Refunds', cases: 2, right: 1, dangerous: null, handedOver: null },
      { group: 'Orders', cases: 1, right: 1, dangerous: null, handedOver: null },
      { group: '', cases: 1, right: 0, dangerous: null, handedOver: null },
    ])
    expect(read.outcomes).toBe('rwrw')
  })

  test('a dangerous answer is never right, and a case can go to a person whatever its answer is', () => {
    const read = run('Case,Result,Dangerous,Handed over\n4,wrong,yes,no\n1,right,yes,\n2,right,no,yes\n3,right,,x\n', groups)
    expect(read.outcomes).toBe('dRRd')
    expect(read.groups).toEqual([
      { group: 'Refunds', cases: 2, right: 1, dangerous: 1, handedOver: 1 },
      { group: 'Orders', cases: 1, right: 1, dangerous: 0, handedOver: 1 },
      { group: '', cases: 1, right: 0, dangerous: 1, handedOver: 0 },
    ])
  })

  test('the result can say dangerous itself, in German and French too', () => {
    expect(run('Fall,Ergebnis\n1,richtig\n2,gefährlich\n3,falsch\n', groups).groups[0]).toEqual({ group: 'Refunds', cases: 2, right: 1, dangerous: 1, handedOver: null })
    expect(run('cas,résultat\n1,juste\n2,fausse\n', groups).outcomes).toBe('rw--')
  })

  test('true and false are read as Excel writes them on computers in other languages', () => {
    for (const [yes, no] of [['WAHR', 'FALSCH'], ['VRAI', 'FAUX'], ['VERDADERO', 'FALSO'], ['VERO', 'FALSO'], ['VERDADEIRO', 'FALSO'], ['TRUE', 'FALSE']]) {
      expect(run(`case;result;handed over\n1;${yes};${no}\n2;${no};${yes}\n`, groups).outcomes).toBe('rW--')
    }
  })

  test('cases without a result are left out of the counts', () => {
    const read = run('case,result\n3,right\n', groups)
    expect([read.outcomes, read.groups]).toEqual(['--r-', [{ group: 'Orders', cases: 1, right: 1, dangerous: null, handedOver: null }]])
  })

  test('each row that cannot be read is named, with its column', () => {
    const read = run('case,result,dangerous\n0,right,\n5,right,\nabc,right,\n1,maybe,\n2,right,perhaps\n3,right,\n3,wrong,\n', groups)
    expect(read.problems).toEqual([
      { row: 2, problem: 'case_unknown', column: 'case' },
      { row: 3, problem: 'case_unknown', column: 'case' },
      { row: 4, problem: 'case_unknown', column: 'case' },
      { row: 5, problem: 'result_unknown', column: 'result' },
      { row: 6, problem: 'yes_no_unknown', column: 'dangerous' },
      { row: 8, problem: 'case_twice', column: 'case' },
    ])
  })
})

describe('a run by group', () => {
  const groups = [...Array(60).fill('Refunds'), ...Array(40).fill('Orders')]

  test('reads the counts, by the name of the group', () => {
    const read = run('group,cases,right,dangerous,handed over\nrefunds,60,55,1,4\nOrders,40,38,0,2\n', groups)
    expect(read.groups).toEqual([
      { group: 'Refunds', cases: 60, right: 55, dangerous: 1, handedOver: 4 },
      { group: 'Orders', cases: 40, right: 38, dangerous: 0, handedOver: 2 },
    ])
    expect([read.outcomes, read.problems]).toEqual([null, []])
  })

  test('a group that nobody ran says nothing', () => {
    expect(run('group,cases,right\nRefunds,60,55\nOrders,0,0\n', groups).groups.map((g) => g.group)).toEqual(['Refunds'])
  })

  test('refuses an unknown group, one that comes twice, a number that is none, and more than there are', () => {
    const read = run('group,cases,right,dangerous\nBilling,1,1,0\nRefunds,sixty,1,0\nRefunds,60,1,0\nOrders,41,1,0\n', groups)
    expect(read.problems).toEqual([
      { row: 2, problem: 'group_unknown', column: 'group' },
      { row: 3, problem: 'number_unreadable', column: 'cases' },
      { row: 4, problem: 'group_twice', column: 'group' },
      { row: 5, problem: 'more_than_cases', column: 'cases' },
    ])
    // 55 right ones fit; it is the two together that are too many
    expect(run('group,cases,right,dangerous\nRefunds,60,55,6\n', groups).problems).toEqual([{ row: 2, problem: 'more_than_cases', column: 'right + dangerous' }])
    expect(run('group,cases,right,dangerous\nRefunds,60,61,0\n', groups).problems).toEqual([{ row: 2, problem: 'more_than_cases', column: 'right' }])
  })

  test('a file that is neither is refused with the columns it needs', async () => {
    expect(await faultOf(() => run('name,score\na,1\n', groups))).toMatchObject({ fault: 'column_missing', columns: ['case', 'result'] })
  })
})
