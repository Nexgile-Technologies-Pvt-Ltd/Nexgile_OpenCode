/** From what somebody chose to the files of a model: single files, a folder, an archive, and what people send to hurt us. */
import { describe, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { pickModel, PICK_LIMITS, readModel, type Chosen } from '../index.ts'

const bytes = (text: string) => strToU8(text)
const file = (path: string, text = 'metrics: []\n'): Chosen => ({ path, bytes: bytes(text) })
const zip = (files: Record<string, string | Uint8Array>, name = 'models.zip'): Chosen => ({ path: name, bytes: zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, typeof text === 'string' ? bytes(text) : text]))) })
const paths = (chosen: Chosen[]) => { const picked = pickModel(chosen); return picked.ok ? picked.files.map(({ path }) => path) : picked.code }

describe('what somebody chose', () => {
  test('one file is meant, whatever it is called; of several only those that can hold a model', () => {
    expect(paths([file('revenue.txt')])).toEqual(['revenue.txt'])
    expect(paths([file('b.yml'), file('a.yaml'), file('revenue.sql'), file('README.md')])).toEqual(['a.yaml', 'b.yml', 'revenue.sql'])
    expect(pickModel([file('models/shop.yml'), file('models/orders.sql'), file('dbt_packages/x/y.yml'), file('logo.png')])).toMatchObject({ ok: true, files: [{ path: 'models/shop.yml' }], others: 3, left: [] })
  })
  test('an archive, with the folders in it', () => {
    expect(pickModel([zip({ 'shop/models/a.yml': 'metrics: []\n', 'shop/README.md': '# x\n', './b.yml': 'x: 1\n' })])).toMatchObject({ ok: true, files: [{ path: 'b.yml', text: 'x: 1\n' }, { path: 'shop/models/a.yml' }], others: 1 })
    // one that lies somewhere in a folder is not what somebody meant with the folder
    expect(pickModel([file('x/a.yml'), { ...zip({ 'b.yml': 'x: 1\n' }), path: 'x/b.zip' }])).toMatchObject({ ok: true, files: [{ path: 'x/a.yml' }], others: 1 })
  })
  test('UTF-8 with and without its mark, UTF-16 as Power BI writes it, and what is no text', () => {
    const utf16 = (text: string, mark: boolean) => { const body = new Uint8Array(new Uint16Array([...text].map((sign) => sign.charCodeAt(0))).buffer); return mark ? Uint8Array.from([0xff, 0xfe, ...body]) : body }
    for (const one of [bytes('\uFEFF{"a": "ü"}'), bytes('{"a": "ü"}'), utf16('{"a": "ü"}', true), utf16('{"a": "ü"}', false)]) {
      const picked = pickModel([{ path: 'model.bim', bytes: one }])
      expect(picked.ok && picked.files[0]!.text.replace('\uFEFF', '')).toBe('{"a": "ü"}')
    }
    expect(pickModel([file('a/a.yml'), { path: 'a/b.yml', bytes: Uint8Array.from([0xc3, 0x28]) }])).toMatchObject({ ok: true, left: ['a/b.yml'] })
    expect(pickModel([{ path: 'b.yml', bytes: Uint8Array.from([0xc3, 0x28]) }])).toEqual({ ok: false, code: 'nothing' })
  })
  test('a template of Power BI has its model in it, and a report says what to do', () => {
    const schema = new Uint8Array(new Uint16Array([...'{"name":"x","compatibilityLevel":1567,"model":{"tables":[{"name":"Orders","columns":[{"name":"Total","dataType":"decimal","sourceColumn":"Total"}],"partitions":[{"name":"p","source":{"type":"m","expression":"let s = Sql.Database(\\"x\\", \\"y\\"), t = s{[Schema=\\"sales\\",Item=\\"orders\\"]}[Data] in t"}}]}]}}'].map((sign) => sign.charCodeAt(0))).buffer)
    const picked = pickModel([zip({ 'Version': '1', DataModelSchema: schema, 'Report/Layout': '{}' }, 'shop.pbit')])
    expect(picked).toMatchObject({ ok: true, files: [{ path: 'shop.bim' }] })
    expect(picked.ok && readModel(picked.files)).toMatchObject({ ok: true, model: { format: 'power_bi', tables: [{ name: 'Orders' }] } })
    expect(pickModel([zip({ DataModel: 'binary', Version: '1' }, 'shop.pbix')])).toEqual({ ok: false, code: 'power_bi_report', file: 'shop.pbix' })
  })
})

describe('what is sent to hurt us', () => {
  test('a name that leads out of the archive, and a link in it', () => {
    for (const name of ['../../etc/x.yml', 'a/../../x.yml', '/etc/x.yml', 'C:/x.yml', '..\\x.yml']) expect([name, paths([zip({ [name]: 'x: 1\n', 'a.yml': 'x: 1\n' })])]).toEqual([name, 'leaves'])
    const linked = zip({ 'a.yml': 'metrics: []\n', 'secrets.yml': '/etc/passwd' }).bytes.slice()
    // the second entry of the list becomes a link of Unix
    const view = new DataView(linked.buffer)
    const at = linked.findIndex((_, place) => place + 4 <= linked.length && view.getUint32(place, true) === 0x02014b50 && new TextDecoder().decode(linked.subarray(place + 46, place + 57)) === 'secrets.yml')
    linked[at + 5] = 3
    view.setUint32(at + 38, 0o120777 * 65_536, true)
    expect(pickModel([{ path: 'x.zip', bytes: linked }])).toMatchObject({ ok: true, files: [{ path: 'a.yml' }], others: 1 })
  })
  test('10 GB in some KB, 100,000 files, and a list that lies', () => {
    const large = zip({ 'a.yml': new Uint8Array(PICK_LIMITS.bytes + 1) })
    expect(large.bytes.length).toBeLessThan(100_000)
    expect(pickModel([large])).toEqual({ ok: false, code: 'too_large' })
    // the list says 10 bytes, and much more comes out
    const lies = large.bytes.slice()
    const view = new DataView(lies.buffer)
    for (let at = 0; at + 4 < lies.length; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 10, true)
    expect(pickModel([{ path: 'x.zip', bytes: lies }])).toEqual({ ok: false, code: 'too_much' })
    expect(paths([zip(Object.fromEntries(Array.from({ length: PICK_LIMITS.files + 1 }, (_, n) => [`${n}.yml`, 'x: 1'])))])).toBe('too_many_files')
    expect(paths([zip(Object.fromEntries(Array.from({ length: 20_001 }, (_, n) => [`${n}.txt`, ''])))])).toBe('too_many')
    expect(paths([zip({ 'a.txt': 'x' })])).toBe('nothing')
    expect(paths([{ path: 'a.zip', bytes: zip({ 'a.yml': 'metrics: []\n' }).bytes.slice(0, 60) }])).toBe('damaged')
  })
  test('nothing at all, and an empty file', () => {
    expect(pickModel([])).toEqual({ ok: false, code: 'nothing' })
    expect(pickModel([file('a.yml', '')])).toMatchObject({ ok: true, files: [{ text: '' }] })
  })
})
