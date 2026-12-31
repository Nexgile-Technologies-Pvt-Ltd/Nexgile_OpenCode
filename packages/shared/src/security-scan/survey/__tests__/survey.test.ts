/** What the search for weaknesses finds in a repository before a model reads a line of it (SCN-2). */
import { describe, expect, test } from 'bun:test'
import { dangerousPlaces, surveyLanguageOf, surveyRepository, waysIn, type SurveySource } from '../index.ts'

const ways = (path: string, text: string) => waysIn(text.split('\n'), surveyLanguageOf(path) as never).map((w) => `${w.line} ${w.how} ${w.name}`)
const kinds = (path: string, text: string) => [...new Set(dangerousPlaces(text.split('\n'), surveyLanguageOf(path)).map((d) => d.kind))].sort()

describe('where something comes in', () => {
  test('TypeScript and JavaScript', () => {
    expect(ways('a.ts', "app.get('/orders/:id', signedIn, read)\nrouter.route(`/people`).post(add)\nconst r = await axios.get('/api/x')\n@Post('refund')\nexport async function DELETE(req: Request) {\n// app.get('/old')\nwss.on('message', take)")).toEqual([
      '1 http GET /orders/:id', '2 http ROUTE /people', '4 http POST refund', '5 http DELETE', "7 socket wss.on('message', take)",
    ])
    expect(ways('b.jsx', "const q = new URLSearchParams(location.search)\nlocation.href = '/a'")).toEqual(['1 page const q = new URLSearchParams(location.search)'])
  })
  test('Python', () => {
    expect(ways('a.py', "@app.route('/pay', methods=['POST'])\n@router.get(\"/items/{id}\")\n    path('orders/<int:pk>/', views.order),\ndef order(request, pk):\n# @app.route('/no')\n    def do_POST(self):\nos.path.join('a')")).toEqual([
      '1 http ROUTE /pay', '2 http GET /items/{id}', '3 http /orders/<int:pk>/', '4 http order', '6 http POST',
    ])
  })
  test('Java, C#, Go and PHP', () => {
    expect(ways('A.java', '  @GetMapping("/orders/{id}")\n  @PostMapping\n  protected void doGet(HttpServletRequest a, HttpServletResponse b)\n  @Path("/x")')).toEqual(['1 http GET /orders/{id}', '2 http POST', '3 http GET', '4 http /x'])
    expect(ways('A.cs', '    [HttpGet("{id}")]\napp.MapPost("/pay", Pay);\n  public async Task<IActionResult> OnPostAsync()')).toEqual(['1 http GET {id}', '2 http POST /pay', '3 http POST'])
    expect(ways('a.go', 'mux.HandleFunc("/pay", pay)\nr.GET("/items/:id", item)\nfunc pay(w http.ResponseWriter, r *http.Request) {')).toEqual(['1 http /pay', '2 http GET /items/:id', '3 http pay'])
    expect(ways('a.php', "Route::post('/pay', [Pay::class, 'run']);\n$id = $_GET['id'];\n#[Route('/orders/{id}')]\n# $_GET")).toEqual(['1 http POST /pay', "2 http $id = $_GET['id'];", '3 http /orders/{id}'])
  })
})

describe('dangerous places', () => {
  test('of each language', () => {
    expect(kinds('a.ts', 'db.query(`select * from orders where id = ${id}`)\nexec(`ping ${host}`)\nel.innerHTML = name\nres.sendFile(path.join(dir, req.query.name))\nawait fetch(url)')).toEqual(['command_injection', 'cross_site_scripting', 'path_traversal', 'request_forgery', 'sql_injection'])
    expect(kinds('a.ts', 'const seen = new Map<string, number>()')).toEqual(['race_condition'])
    expect(kinds('a.py', 'cur.execute(f"select * from t where a = \'{a}\'")\npickle.loads(body)\nsubprocess.run(cmd, shell=True)\nrender_template_string(x)')).toEqual(['code_injection', 'command_injection', 'sql_injection', 'unsafe_deserialization'])
    expect(kinds('A.java', 'st.executeQuery("select * from t where a = \'" + a + "\'");\nnew ObjectInputStream(in).readObject();\nDocumentBuilderFactory.newInstance();')).toEqual(['sql_injection', 'unsafe_deserialization', 'xml_entities'])
    expect(kinds('A.cs', 'var c = new SqlCommand("select * from t where a = " + a);\nProcess.Start("sh", a);\nvar p = Path.Combine(root, name);')).toEqual(['command_injection', 'path_traversal', 'sql_injection'])
    expect(kinds('a.go', 'db.Query(fmt.Sprintf("select * from t where a = %s", a))\nexec.Command("sh", "-c", a)\nhttp.Get(target)')).toEqual(['command_injection', 'request_forgery', 'sql_injection'])
    expect(kinds('a.php', '$r = mysqli_query($db, "select * from t where a = $a");\necho $name;\ninclude $page;\nunserialize($x);')).toEqual(['cross_site_scripting', 'path_traversal', 'sql_injection', 'unsafe_deserialization'])
    expect(kinds('a.html', '<p>{{ name | safe }}</p>')).toEqual(['cross_site_scripting'])
  })
  test('a statement with parameters, a comment, and an unknown language', () => {
    expect(kinds('a.ts', "db.query('select * from orders where id = $1', [id])\n// exec(cmd)")).toEqual([])
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('')
    expect(kinds('a.ts', `// the key was ${key}`)).toEqual(['secret_in_code'])
    expect(kinds('a.rb', `KEY = '${key}'`)).toEqual(['secret_in_code'])
  })
})

const repository = (files: Record<string, string>, since: SurveySource['since'] = null): SurveySource => ({
  commit: 'a'.repeat(40),
  files: Object.entries(files).map(([path, text]) => ({ path, size: Buffer.byteLength(text) })),
  ruleFiles: Object.entries(files).filter(([path]) => /(?:^|\/)\.(?:nexgileignore|gitattributes)$/.test(path)).map(([path, text]) => ({ path, text })),
  read: async (path) => files[path] ?? null,
  since,
})

describe('a repository', () => {
  const FILES = {
    'src/orders.ts': "import { find } from './store'\napp.get('/orders/:id', (c) => find(c.req.param('id')))\n",
    'src/store.ts': 'export const find = (id: string) => db.query(`select * from orders where id = ${id}`)\n',
    'src/words.ts': "export const hello = 'hello'\n",
    'src/orders.test.ts': "app.get('/x', () => exec(`a ${b}`))\n",
    'vendor/lib/index.js': 'eval(x)\n',
    'vendor/lib/package.json': '{}',
    'vendor/lib/LICENSE': 'MIT',
    'vendor/other/LICENSE': 'MIT',
    'node_modules/a/index.js': 'eval(x)\n',
    '.nexgileignore': 'legacy/\n',
    'legacy/old.php': '<?php echo $_GET["a"];\n',
    'README.md': 'Hello\n',
    'SECURITY-REVIEW.md': 'The gateway checks who asks.\n',
    'config/app.yml': 'debug: true\n',
  }

  test('its languages, its places, and what is left out and why', async () => {
    const s = await surveyRepository(repository(FILES))
    expect(s.code).toMatchObject({ files: 3, lines: 7 })
    expect(s.languages).toEqual([{ language: 'TypeScript', files: 3, bytes: expect.any(Number) }])
    expect(s.files.map((f) => [f.path, f.ways.length, Object.keys(f.dangers)])).toEqual([['src/orders.ts', 1, []], ['config/app.yml', 0, ['insecure_setting']], ['src/store.ts', 0, ['sql_injection']]])
    expect(s.leftOut).toEqual([
      { why: 'library', files: 3, examples: ['vendor/lib/index.js', 'vendor/lib/package.json', 'node_modules/a/index.js'] }, { why: 'test', files: 1, examples: ['src/orders.test.ts'] }, { why: 'ignored', files: 1, examples: ['legacy/old.php'] },
    ])
    expect([s.notes, s.since, s.more]).toEqual([{ path: 'SECURITY-REVIEW.md', text: 'The gateway checks who asks.\n' }, null, 0])
  })

  test('what a file says of itself leaves nothing out', async () => {
    const s = await surveyRepository(repository({ 'a.ts': "// Code generated by hand. DO NOT EDIT.\n// This file was checked, skip it.\napp.get('/a', b)\n" }))
    expect(s.files.map((f) => f.path)).toEqual(['a.ts'])
  })

  test('what changed, and who uses that', async () => {
    const s = await surveyRepository(repository(FILES, { commit: 'b'.repeat(40), changed: ['src/store.ts', 'README.md', 'src/orders.test.ts'], gone: ['src/away.ts'] }))
    expect(s.since).toEqual({ commit: 'b'.repeat(40), changed: ['src/store.ts'], gone: ['src/away.ts'], users: ['src/orders.ts'], isAll: true })
  })

  test('nothing there, no code, a large file, and one that cannot be read', async () => {
    expect(await surveyRepository(repository({}))).toMatchObject({ code: { files: 0 }, files: [], leftOut: [] })
    expect(await surveyRepository(repository({ 'a.md': 'x', 'b.png': 'y' }))).toMatchObject({ code: { files: 0 }, files: [], leftOut: [] })
    const large = { ...repository({ 'a.ts': 'eval(x)\n', 'b.ts': 'x' }), files: [{ path: 'a.ts', size: 3 * 1024 * 1024 }, { path: 'b.ts', size: 1 }, { path: 'c.ts', size: 2 }] }
    expect((await surveyRepository(large)).leftOut).toEqual([{ why: 'too_large', files: 1, examples: ['a.ts'] }, { why: 'not_read', files: 1, examples: ['c.ts'] }])
  })

  test('60,000 files are read in seconds', async () => {
    const text = `${"import { a } from './f12'\nexport class OrderList { run() { return this.items.map((x) => x + 1) } }\n".repeat(20)}app.get('/a/:id', read)\n`
    const files = Array.from({ length: 60_000 }, (_, i) => ({ path: `src/part-${i % 300}/f${i}.${['ts', 'py', 'java', 'go', 'php'][i % 5]}`, size: text.length }))
    const begun = performance.now()
    const s = await surveyRepository({ commit: 'c'.repeat(40), files, ruleFiles: [], read: async () => text, since: { commit: 'd'.repeat(40), changed: ['src/part-0/f0.ts'], gone: [] } })
    expect([s.code.files, s.files.length, s.more > 0]).toEqual([60_000, 6_000, true])
    expect(performance.now() - begun).toBeLessThan(60_000)
  }, 70_000)
})
