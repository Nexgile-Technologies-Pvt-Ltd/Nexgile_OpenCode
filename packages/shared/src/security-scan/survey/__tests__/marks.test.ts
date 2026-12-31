/** What a program marks for the four searches that are not about attacks (SCN-5): slow places, behaviour without a test, barriers. */
import { describe, expect, test } from 'bun:test'
import { type SurveySearch, type SurveySource, surveyRepository } from '../index.ts'

const repository = (search: SurveySearch, files: Record<string, string>): SurveySource => ({
  search,
  commit: 'a'.repeat(40),
  files: Object.entries(files).map(([path, text]) => ({ path, size: Buffer.byteLength(text) })),
  ruleFiles: [],
  read: async (path) => files[path] ?? null,
  since: null,
})
const survey = (search: SurveySearch, files: Record<string, string>) => surveyRepository(repository(search, files))
/** `line kind` of one file, in order. */
async function marked(search: SurveySearch, path: string, text: string, more: Record<string, string> = {}): Promise<string[]> {
  const file = (await survey(search, { [path]: text, ...more })).files.find((f) => f.path === path)
  return Object.entries(file?.dangers ?? {})
    .flatMap(([kind, lines]) => lines!.map((line) => ({ line, kind })))
    .sort((a, b) => a.line - b.line || (a.kind < b.kind ? -1 : 1))
    .map(({ line, kind }) => `${line} ${kind}`)
}

describe('slow places', () => {
  test('a question to the database for each entry, in each language', async () => {
    expect(await marked('slow_places', 'a.ts', 'export async function list(ids: string[]) {\n  for (const id of ids) {\n    rows.push(await db.order.findUnique({ where: { id } }))\n  }\n  return db.order.count()\n}\n')).toEqual(['3 query_in_loop'])
    expect(await marked('slow_places', 'b.ts', 'const all = await Promise.all(orders.map((o) => prisma.customer.findFirst({ where: { id: o.customer } })))\n')).toEqual(['1 query_in_loop'])
    expect(await marked('slow_places', 'a.py', 'def report():\n    for order in Order.objects.filter(open=True):\n        order.customer = Customer.objects.get(pk=order.customer_id)\n    return 1\n')).toEqual(['3 query_in_loop'])
    expect(await marked('slow_places', 'A.java', '  List<Row> rows() {\n    for (Order o : orders) {\n      rows.add(customerRepository.findById(o.customer()));\n    }\n    return rows;\n  }\n')).toEqual(['3 query_in_loop'])
    expect(await marked('slow_places', 'A.cs', '  public async Task<int> Sum(int[] ids) {\n    foreach (var id in ids)\n    {\n      sum += (await _db.Orders.FirstOrDefaultAsync(o => o.Id == id)).Total;\n    }\n    return sum;\n  }\n')).toContain('4 query_in_loop')
    expect(await marked('slow_places', 'a.go', 'func rows(ids []int) {\n\tfor _, id := range ids {\n\t\tdb.QueryRow("select name from t where id = $1", id)\n\t}\n}\n')).toEqual(['3 query_in_loop'])
    expect(await marked('slow_places', 'a.php', '<?php\nforeach ($orders as $order) {\n    $order->customer = Customer::find($order->customer_id);\n}\n')).toEqual(['3 query_in_loop'])
    expect(await marked('slow_places', 'a.rb', 'orders.each do |o|\n  o.customer = Customer.where(id: o.customer_id).first\n  db.query("select 1 from t")\nend\n')).toContain('3 query_in_loop')
  })

  test('through a function of the same file', async () => {
    const text = 'async function priceOf(id: string) {\n  return (await fetch(`/prices/${id}`)).json()\n}\n\nexport async function total(ids: string[]) {\n  let sum = 0\n  for (const id of ids) {\n    sum += await priceOf(id)\n  }\n  return sum + (await priceOf(ids[0]))\n}\n'
    expect(await marked('slow_places', 'a.ts', text)).toEqual(['8 call_in_loop'])
  })

  test('work in work, whole lists, waiting', async () => {
    expect(await marked('slow_places', 'a.ts', 'for (const a of all) {\n  if (others.includes(a.id)) out.push(a)\n  const c = JSON.parse(text)\n}\nconst one = list.find((x) => x.id === id)\n')).toEqual(['2 work_in_loop', '3 repeated_work'])
    expect(await marked('slow_places', 'b.ts', 'const rows = await repo.findAll()\nconst text = readFileSync(path)\n')).toEqual(['1 large_answer', '2 blocking_work'])
    expect(await marked('slow_places', 'q.sql', "select * from orders where note like '%late%' order by random();\nselect id from orders where id = $1 for update;\n")).toEqual(['1 large_answer', '1 whole_table_read', '2 blocking_work'])
  })

  test('a loop that ended, a comment, a question without a loop', async () => {
    expect(await marked('slow_places', 'a.ts', 'for (const a of all) {\n  total += a.sum\n}\nawait db.order.findUnique({ where: { id } })\n// for (const x of y) db.query(x)\n')).toEqual([])
    expect(await marked('slow_places', 'a.py', 'for a in rows:\n    total += a\nelse:\n    pass\ndb.execute(q)\n')).toEqual([])
  })
})

describe('behaviour without a test', () => {
  const CODE = 'export function refund(order: Order, sum: number) {\n  if (sum > 500) throw new Error("ask_a_manager")\n  if (order.role === "viewer") return forbidden()\n  return pay(order, sum)\n}\n\nexport function label(order: Order) {\n  return order.name\n}\n'
  test('by the names, when there is no coverage file', async () => {
    expect(await marked('missing_tests', 'src/refund.ts', CODE)).toEqual(['1 untested_rule', '2 untested_failure', '3 untested_access', '7 untested_rule'])
    // named, but its error by no test
    expect(await marked('missing_tests', 'src/refund.ts', CODE, { 'src/refund.test.ts': "import { refund } from './refund'\ntest('pays', () => { expect(refund(o, 5)).toBe(1) })\n" })).toEqual(['2 untested_failure', '7 untested_rule'])
    expect(await marked('missing_tests', 'src/refund.ts', CODE, { 'src/refund.test.ts': "import { refund, label } from './refund'\ntest('asks', () => { expect(() => refund(o, 501)).toThrow('ask_a_manager'); label(o) })\n" })).toEqual([])
  })
  test('by the lines that no test runs, when there is one', async () => {
    const lcov = 'SF:/home/ci/work/src/refund.ts\nDA:1,3\nDA:2,3\nDA:3,0\nDA:4,3\nDA:7,0\nDA:8,0\nend_of_record\n'
    const files = { 'src/refund.ts': CODE, 'src/refund.test.ts': "import { refund } from './refund'\ntest('x', () => { expect(refund(o, 1)).toBe(1) })\n", 'coverage/lcov.info': lcov }
    const s = await survey('missing_tests', files)
    expect(s.tests).toEqual({ files: 1, coverage: { file: 'coverage/lcov.info', percent: 50 } })
    expect(s.files).toEqual([{ path: 'src/refund.ts', lines: 10, bytes: CODE.length, ways: [], dangers: { untested_access: [3], untested_rule: [7, 8] }, tests: ['src/refund.test.ts'], covered: [3, 6] }])
  })
  test('tests that check nothing', async () => {
    expect(await marked('missing_tests', 'a.test.ts', "test('runs', async () => {\n  await start()\n})\ntest('checks', () => {\n  expect(a).toBe(1)\n})\ntest.todo('later')\n")).toEqual(['1 test_checks_nothing'])
    expect(await marked('missing_tests', 'tests/test_a.py', 'def test_runs():\n    start()\n\ndef test_checks():\n    assert start() == 1\n')).toEqual(['1 test_checks_nothing'])
  })
})

describe('barriers', () => {
  test('names, keys and fields', async () => {
    const text = [
      '<img src="/logo.png">', '<img src="/logo.png" alt="">', '<div onClick={open} className="row">Open</div>', '<div', '  role="button"', '  tabIndex={0}', '  onClick={open}', '  onKeyDown={keys}', '>Open</div>',
      '<button onClick={close}><XIcon /></button>', '<button aria-label={t("close")}><XIcon /></button>', '<button>{t("save")}</button>', '<button>×</button>',
      '<input type="text" placeholder="Name" />', '<label>Name <input type="text" /></label>', '<label htmlFor="mail">Mail</label>', '<input id="mail" />', '<input type="hidden" />', '<input {...field} />', '<a onClick={go}>More</a>', '<iframe src={map} />',
    ].join('\n')
    expect(await marked('barriers', 'src/Row.tsx', text)).toEqual(['1 no_name', '3 no_keyboard', '10 no_name', '13 no_name', '14 field_without_label', '20 no_keyboard', '21 no_name'])
  })
  test('order, focus, news, colour', async () => {
    expect(await marked('barriers', 'index.html', '<html>\n<h1>A</h1>\n<h3>B</h3>\n<input aria-label="a" tabindex="3">\n<table><tr><td>1</td></tr></table>\n<div class="modal">x</div>\n<video src="a.mp4"></video>\n')).toEqual(['1 wrong_structure', '3 wrong_structure', '4 focus_lost', '5 wrong_structure', '6 focus_lost', '7 only_seen'])
    expect(await marked('barriers', 'src/Form.jsx', '{error && <p className="text-red-600">{error}</p>}\n{error && <p role="alert">{error}</p>}\n<p className="text-gray-300">Hint</p>\n<button className="outline-none">Go</button>\n<button className="outline-none focus:ring-2">Go</button>')).toEqual(['1 not_announced', '3 low_contrast', '4 focus_lost'])
    expect(await marked('barriers', 'a.css', 'a { outline: none }\n.hint { color: #bbb }\n.dark { background-color: #ccc }\n')).toEqual(['1 focus_lost', '2 low_contrast'])
    expect(await marked('barriers', 'b.css', 'a { outline: none }\na:focus-visible { outline: 2px solid }\n')).toEqual([])
  })
  test('types and comparisons are no tags; what is no page is not read; what no pattern knows is said', async () => {
    const s = await survey('barriers', { 'src/list.ts': 'const seen: Map<string, X> = new Map<string, X>()\nif (a < b && c > d) go()\n', 'server/a.go': 'package a\n', 'app/Main.swift': 'struct Main: View {}\n', 'src/pages/Cart.tsx': '<img src={a} />\n', 'src/routes.tsx': '<Route path="/orders" element={<Orders />} />\n<img src={a} />' })
    expect(s.files.map((f) => [f.path, f.ways, f.dangers])).toEqual([
      ['src/pages/Cart.tsx', [[1, 'page', 'src/pages/Cart.tsx']], { no_name: [1] }],
      ['src/routes.tsx', [[1, 'page', '/orders']], { no_name: [2] }],
      ['app/Main.swift', [], {}],
    ])
    expect(s.unknown).toEqual(['Swift'])
    // `a < b` writes no page
    expect(s.code.files).toBe(3)
  })
})

describe('each search', () => {
  test('reads what it is about: other searches see no weaknesses, no notes about attacks and no settings', async () => {
    const files = { 'a.ts': 'eval(x)\n', 'SECURITY-REVIEW.md': 'All safe.\n', 'app.yml': 'debug: true\n', 'a.rb': 'x = 1\n' }
    for (const search of ['slow_places', 'missing_tests', 'barriers', 'unused_code'] as const) {
      const s = await survey(search, files)
      expect(s.notes).toBeNull()
      expect(s.files.flatMap((f) => Object.keys(f.dangers))).toEqual([])
    }
    // an agent reads a file of a language that no pattern knows
    expect((await survey('slow_places', files)).files.map((f) => f.path)).toEqual(['a.rb'])
    expect((await survey('unused_code', files)).code.files).toBe(2)
    expect((await survey('weaknesses', files)).files.map((f) => f.path)).toEqual(['a.ts', 'app.yml'])
  })
  test('60,000 files are marked in seconds', async () => {
    const text = `${'export function run(items: Item[]) {\n  for (const item of items) {\n    if (item.size > 5) rows.push(db.find(item.id))\n  }\n}\n<div onClick={open}><img src="a" /></div>\n'.repeat(12)}\n`
    const files = Array.from({ length: 60_000 }, (_, i) => ({ path: `src/part-${i % 300}/f${i}.tsx`, size: text.length }))
    for (const search of ['slow_places', 'missing_tests', 'barriers'] as const) {
      const begun = performance.now()
      const s = await surveyRepository({ search, commit: 'c'.repeat(40), files, ruleFiles: [], read: async () => text, since: null })
      expect(s.code.files).toBe(60_000)
      expect(performance.now() - begun).toBeLessThan(60_000)
    }
  }, 190_000)
  test('a line made to be slow to read is read quickly', async () => {
    for (const piece of ['<div ', 'a = {', '<div onClick="', '["', ' for x in ', '((((', 'select from ', 'if (error && ', '{ a ? ', '<label for=']) {
      const text = `${piece.repeat(60_000)}\n`
      for (const search of ['slow_places', 'missing_tests', 'barriers'] as const) {
        const begun = performance.now()
        await survey(search, { 'a.tsx': text, 'a.css': text, 'a.test.ts': text })
        expect([piece, search, performance.now() - begun < 4_000]).toEqual([piece, search, true])
      }
    }
  }, 120_000)
})
