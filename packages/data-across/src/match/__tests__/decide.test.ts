import { describe, expect, test } from 'bun:test'
import { makeLists } from '../../../bench/match/lists.ts'
import { cleanRecord, decide, FIELDS, type Field, type FoundPair, type MatchRow, outcomesOf } from '../index.ts'

type Said = { key: string } & { [F in Field]?: string }
const row = ({ key, ...fields }: Said): MatchRow => [key, ...FIELDS.map((field) => fields[field] ?? null)]
/** What a record is found as, among a crowd of others: a list with two records alone says nothing about what is rare. */
const CROWD = makeLists({ seed: 77, left: 500, right: 700, both: 350 })
function among(left: Said[], right: Said[]) {
  const [lefts, rights] = [[...left.map(row), ...CROWD.left], [...right.map(row), ...CROWD.right]]
  const { pairs } = decide(lefts.map(cleanRecord), rights.map(cleanRecord))
  const found = (key: string): (FoundPair & { to: string }) | undefined => {
    const pair = pairs.find((one) => lefts[one.left]![0] === key)
    return pair && { ...pair, to: rights[pair.right]![0] }
  }
  return { said: (key: string) => { const pair = found(key); return pair ? `${pair.result} ${pair.to}` : 'none' }, found, pairs }
}

const NORDWERK = { name: 'Nordwerk Handels GmbH', street: 'Hafenstraße 12', postalCode: '20457', town: 'Hamburg', phone: '+49 40 1234711', mail: 'einkauf@nordwerk.test' }
const HANS = { name: 'Hans Brettschneider', street: 'Lindenweg 4', postalCode: '35037', town: 'Marburg', phone: '06421 998877', mail: 'hans.brettschneider@webmail.test' }

describe('the same thing', () => {
  test('written in another way', () => {
    const { said } = among(
      [{ key: 'S1', name: 'NORDWERK HANDELSGES. MBH', street: 'Hafenstr.12', postalCode: 'D-20457', phone: '040/12 34-711' }, { key: 'S2', name: 'Brettschneider, H.', mail: 'Hans.Brettschneider@webmail.test' }],
      [{ key: 'C1', ...NORDWERK }, { key: 'C2', ...HANS }])
    expect([said('S1'), said('S2')]).toEqual(['same C1', 'same C2'])
  })
  test('only a name and a mail address, as a support system often has it', () => {
    const { said, found } = among([{ key: 'S1', name: 'Nordwerk Handels', mail: 'einkauf@nordwerk.test' }], [{ key: 'C1', ...NORDWERK }])
    expect(said('S1')).toBe('same C1')
    expect(outcomesOf(found('S1')!.pattern)).toEqual({ name: 'same', kind: 'none', address: 'none', phone: 'none', mail: 'same', born: 'none', number: 'none' })
  })
  test('umlauts written as ue, or with the dots gone; Greek, Arabic and Chinese', () => {
    const { said } = among([
      { key: 'S1', name: 'Mueller & Groessl Bau', street: 'Koenigstr. 9', town: 'Muenchen' }, { key: 'S2', name: 'MULLER & GROSSL BAU GMBH', street: 'KONIGSTR 9', postalCode: '80331' },
      { key: 'S3', name: 'Papadopoulos Meta SA', phone: '+30 210 1234599' }, { key: 'S4', name: 'شركة الواحة للتجارة', phone: '+20 2 27361234' }, { key: 'S5', name: '长城贸易', town: 'Hamburg', phone: '040 7654399' },
    ], [
      { key: 'C1', name: 'Müller & Größl Bau GmbH', street: 'Königstraße 9', postalCode: '80331', town: 'München' },
      { key: 'C3', name: 'Παπαδόπουλος Μέτα Α.Ε.', town: 'Αθήνα', phone: '210 1234599' }, { key: 'C4', name: 'شركه الواحه للتجاره ذ.م.م', town: 'القاهرة', phone: '02 27361234' }, { key: 'C5', name: '北京长城贸易有限公司', town: 'Hamburg', phone: '+49 40 7654399' },
    ])
    expect([said('S1'), said('S2'), said('S3'), said('S4'), said('S5')]).toEqual(['same C1', 'same C1', 'same C3', 'same C4', 'same C5'])
  })
  test('somebody who moved is found by the name and the mail address, and the explanation says that the address differs', () => {
    const { said, found } = among([{ key: 'S1', ...HANS, street: 'Bahnhofstr. 88', postalCode: '04103', town: 'Leipzig', phone: undefined }], [{ key: 'C1', ...HANS }])
    expect(said('S1')).toBe('same C1')
    expect(outcomesOf(found('S1')!.pattern)).toMatchObject({ name: 'same', address: 'other', mail: 'same' })
  })
  test('a company with another name since last year: everything else agrees, and somebody looks', () => {
    const { said, found } = among([{ key: 'S1', ...NORDWERK, name: 'Baltica Kontor GmbH' }], [{ key: 'C1', ...NORDWERK }])
    expect(said('S1')).toBe('look C1')
    expect(outcomesOf(found('S1')!.pattern)).toMatchObject({ name: 'other', address: 'same', phone: 'same', mail: 'same' })
  })
})

describe('two things', () => {
  test('Nordwerk GmbH and Nordwerk AG are never taken for one', () => {
    const alone = among([{ key: 'S1', ...NORDWERK, name: 'Nordwerk AG' }], [{ key: 'C1', ...NORDWERK, name: 'Nordwerk GmbH' }])
    expect(alone.said('S1')).not.toStartWith('same')
    const both = among([{ key: 'S1', name: 'Nordwerk AG', street: 'Hafenstr. 12', postalCode: '20457' }, { key: 'S2', name: 'Nordwerk GmbH', street: 'Hafenstr. 12', postalCode: '20457' }], [{ key: 'C1', ...NORDWERK, name: 'Nordwerk GmbH', mail: undefined }, { key: 'C2', ...NORDWERK, name: 'Nordwerk AG', phone: undefined, mail: undefined }])
    expect([both.said('S1'), both.said('S2')]).toEqual(['same C2', 'same C1'])
  })
  test('father and son with one name in one house', () => {
    const { said } = among([{ key: 'S1', ...HANS, name: 'Hans Brettschneider jun.' }, { key: 'S2', name: 'Hans Brettschneider sen.', street: 'Lindenweg 4', postalCode: '35037' }], [{ key: 'C1', ...HANS, name: 'Hans Brettschneider sen.', mail: undefined }])
    expect(said('S1')).not.toStartWith('same')
    expect(said('S2')).toBe('same C1')
    const born = among([{ key: 'S1', ...HANS, born: '1988-02-03', mail: undefined }], [{ key: 'C1', ...HANS, born: '1955-07-19', mail: undefined }])
    expect(born.said('S1')).not.toStartWith('same')
  })
  test('two companies in one house, and somebody of the family', () => {
    const { said } = among([{ key: 'S1', ...NORDWERK, name: 'Seilerei Ahrens', mail: 'post@ahrens.test', phone: '040 998811' }, { key: 'S2', ...HANS, name: 'Petra Brettschneider', mail: 'petra.b@webmail.test' }], [{ key: 'C1', ...NORDWERK }, { key: 'C2', ...HANS }])
    expect(said('S1')).toBe('none')
    expect(said('S2')).not.toStartWith('same')
  })
  test('empty fields, "unknown" and "test" are no reason', () => {
    const empty = (key: string): Said[] => [{ key: `${key}1`, name: 'Test', street: 'unknown', town: '-', phone: '0000000', mail: 'test@test.test' }, { key: `${key}2` }, { key: `${key}3`, name: 'unbekannt', phone: '123456789' }]
    const { said, pairs } = among(empty('S'), empty('C'))
    expect([said('S1'), said('S2'), said('S3')]).toEqual(['none', 'none', 'none'])
    expect(pairs.length).toBeGreaterThan(200)
  })
  test('the same phone for 400 records', () => {
    const phone = '040 555 0199'
    const many = (key: string) => Array.from({ length: 400 }, (_, at): Said => ({ key: `${key}${at}`, name: `Kontor ${String.fromCharCode(65 + (at % 26))}${String.fromCharCode(97 + ((at * 7) % 26))}${String.fromCharCode(97 + ((at * 11 + 3) % 26))}ro${at * 13 + (key === 'S' ? 1 : 9000)}`, phone }))
    const begun = performance.now()
    const { said } = among([...many('S'), { key: 'S-x', name: 'Zweigwerk Ost', phone }], [...many('C'), { key: 'C-x', name: 'Zweigwerk Ost GmbH', phone }])
    expect(Array.from({ length: 400 }, (_, at) => said(`S${at}`)).filter((one) => one.startsWith('same'))).toEqual([])
    expect(said('S-x')).toBe('same C-x')
    expect(performance.now() - begun).toBeLessThan(5_000)
  })
})

describe('names of common words, and nothing else to compare', () => {
  /** The first list has the branches 1 to 300 and the second one 151 to 450. */
  const branches = (nameOf: (at: number) => string) => {
    const list = (from: number, written: (name: string) => string) => Array.from({ length: 300 }, (_, at) => cleanRecord(row({ key: String(from + at), name: written(nameOf(from + at)) })))
    return decide(list(1, (name) => name.toUpperCase()), list(151, (name) => name)).pairs.map(({ left, right, result }) => [left + 1, right + 151, result])
  }
  test('"Filiale 17" stands once in each list: somebody looks at each of them, and the program takes none by itself', () => {
    expect(branches((at) => `Lichtwelt Filiale ${at}`)).toEqual(Array.from({ length: 150 }, (_, at) => [at + 151, at + 151, 'look']))
  })
  test('where each list has most of its words twice, one that stands there once is no rare one', () => {
    // 1 and 2 are both "Filiale 1", and only every tenth is alone
    expect(branches((at) => `Lichtwelt Filiale ${at % 10 === 0 ? at + 1_000 : Math.ceil(at / 2)}`).filter(([left]) => left! as number % 10 === 0)).toEqual([])
  })
})

test('one record fits three others: somebody looks, and the pair says how many more there are', () => {
  const three = ['C1', 'C2', 'C3'].map((key, at): Said => ({ key, name: 'Brettschneider Logistik GmbH', street: `Kaiweg ${at + 1}`, postalCode: '24103', town: 'Kiel' }))
  const { found } = among([{ key: 'S1', name: 'Brettschneider Logistik GmbH', town: 'Kiel' }], three)
  expect(found('S1')).toMatchObject({ result: 'look', others: 2 })
  expect(found('S1')!.sure).toBeLessThan(0.4)
  // one more field decides
  expect(among([{ key: 'S1', name: 'Brettschneider Logistik GmbH', street: 'Kaiweg 2', town: 'Kiel' }], three).found('S1')).toMatchObject({ result: 'same', to: 'C2', others: 0 })
})

test('nothing to compare, one record, and records that hold nothing', () => {
  const clean = (rows: Said[]) => rows.map(row).map(cleanRecord)
  expect(decide([], []).pairs).toEqual([])
  expect(decide(clean([{ key: 'a', ...HANS }]), []).pairs).toEqual([])
  expect(decide([], clean([{ key: 'a', ...HANS }])).pairs).toEqual([])
  expect(decide(clean([{ key: 'a' }, { key: 'b' }]), clean([{ key: 'c' }])).pairs).toEqual([])
  const one = decide(clean([{ key: 'a', ...HANS }]), clean([{ key: 'b', ...HANS }])).pairs
  expect(one).toMatchObject([{ left: 0, right: 0, result: 'same' }])
})

test('a few new records use what the whole match has learned, and come out as in it', () => {
  const { left, right, truth } = makeLists({ seed: 9, left: 2_000, right: 2_000, both: 1_500 })
  const rights = right.map(cleanRecord)
  const all = decide(left.map(cleanRecord), rights)
  const few = left.slice(0, 60)
  const again = decide(few.map(cleanRecord), rights, { learned: all.learned })
  const say = (pairs: FoundPair[]) => pairs.filter((pair) => pair.left < few.length && pair.result === 'same').map((pair) => `${left[pair.left]![0]} ${right[pair.right]![0]}`)
  const [before, now] = [new Set(say(all.pairs)), say(again.pairs)]
  expect(now.filter((pair) => !before.has(pair)).length).toBeLessThanOrEqual(2)
  expect(now.filter((pair) => truth.get(pair.split(' ')[0]!) !== pair.split(' ')[1]).length).toBeLessThanOrEqual(1)
  expect(now.length).toBeGreaterThan(before.size * 0.95)
})

test('the same lists give the same pairs, whatever order they come in', () => {
  const { left, right } = makeLists({ seed: 4, left: 400, right: 400, both: 300 })
  const pairsOf = (lefts: MatchRow[], rights: MatchRow[]) => decide(lefts.map(cleanRecord), rights.map(cleanRecord)).pairs.filter((pair) => pair.others === 0).map((pair) => `${lefts[pair.left]![0]} ${rights[pair.right]![0]} ${pair.result}`).sort()
  expect(pairsOf(left.toReversed(), right.toReversed())).toEqual(pairsOf(left, right))
})

describe('numbers that both sides have', () => {
  const firm = (at: number, number: string | null): MatchRow => [`${at}`, `Firma ${['Aldo', 'Birk', 'Cordes', 'Dahl'][at % 4]}${at * 17} GmbH`, `Kaiweg ${at}`, `${24_000 + at}`, 'Kiel', 'DE', `+49 431 ${300_000 + at * 13}`, `info@firma${at * 17}.test`, null, number]
  const firms = (numberOf: (at: number) => string | null) => Array.from({ length: 300 }, (_, at) => cleanRecord(firm(at, numberOf(at))))
  const inCrm = firms((at) => `C-${String(4_000 + at).padStart(6, '0')}`)
  const resultsOf = (numberOf: (at: number) => string | null) => { const found = decide(firms(numberOf), inCrm).pairs; expect(found.every(({ left, right }) => left === right)).toBe(true); return found.map(({ result }) => result) }

  test('in other ways of writing are one number', () => {
    expect(new Set(resultsOf((at) => [`c${4_000 + at}`, `${4_000 + at}`, `C ${4_000 + at}`, `0000${4_000 + at}`][at % 4]!))).toEqual(new Set(['same']))
  })
  test('that is another one in one pair, a person looks at that pair', () => {
    const results = resultsOf((at) => (at === 7 ? 'C-009999' : `C-${4_000 + at}`))
    expect(results.flatMap((result, at) => (result === 'look' ? [at] : []))).toEqual([7])
  })
  test('of two kinds, such as a customer number and one for taxes, say nothing, and nobody has to look at every pair', () => {
    expect(new Set(resultsOf((at) => `DE${811_000_000 + at * 31}`))).toEqual(new Set(['same']))
  })
})
