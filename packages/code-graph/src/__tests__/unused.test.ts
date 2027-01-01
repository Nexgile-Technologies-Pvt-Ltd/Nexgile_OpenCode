/** Code that nothing uses (`../host/unused.cjs`, DBR-8), from a graph that the packed engine built of a made-up system. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ENGINE, graphDatabase, hostFlags, readGraphManifest, type UnusedCode } from '../index.ts'
import { ask, build, hasNode, host } from './helpers.ts'
import { UNUSED_SYSTEM } from './unused-system.ts'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'code-graph-unused-')))
const root = join(temp, 'system')
const store = join(temp, 'store')
afterAll(() => rmSync(temp, { recursive: true, force: true }))

/**
 * The answer beside reports that are not the engine's own: they take `reportMs`, or say of the files `unreached` that nothing
 * reaches them, as they do in a repository of more files than the engine reads for that. Each look at the clock finds it
 * `stepMs` later.
 */
function lookWith(store: string, root: string, { reportMs = 0, stepMs = 0, unreached = null, args = {} }: { reportMs?: number; stepMs?: number; unreached?: string[] | null; args?: object }): UnusedCode {
  const script = `
    const path = require('node:path')
    const load = require('node:module').createRequire(process.argv[1])
    const engine = path.dirname(load.resolve(process.argv[2] + '/package.json'))
    const lib = load(engine)
    const reports = load(path.join(engine, 'dist', 'graph', 'dead-code.js'))
    const late = report => (...args) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${reportMs}); return report(...args) }
    const unreached = ${JSON.stringify(unreached)}
    const files = unreached && (() => ({ files: unreached.map(filePath => ({ filePath, category: 'unreferenced', language: 'javascript', symbols: [] })) }))
    const connection = lib.DatabaseConnection.open(process.argv[3], { readOnly: true })
    const graph = lib.default.fromReadOnly(connection, process.argv[4], { mode: 'shared', readOnly: true })
    const now = Date.now
    let passed = 0
    if (${stepMs} > 0) Date.now = () => now() + (passed += ${stepMs})
    const found = load('./unused.cjs').unusedOf({ graph, db: connection.getDb() }, process.argv[4], ${JSON.stringify(args)}, { buildDeadCodeReport: late(reports.buildDeadCodeReport), buildUnreachedFilesReport: files || reports.buildUnreachedFilesReport })
    process.stdout.write(JSON.stringify(found))`
  const run = spawnSync('node', [...hostFlags(512), '-e', script, host, ENGINE.package, graphDatabase(store, readGraphManifest(store)!), root], { encoding: 'utf8', env: { ...process.env, NXGRAPH_WASM_RELAUNCHED: '1', NXGRAPH_NO_DAEMON: '1', NXGRAPH_NO_WATCH: '1' } })
  return JSON.parse(run.stdout) as UnusedCode
}

describe.if(hasNode)('code that nothing uses', () => {
  let answer: UnusedCode
  let files: string[]
  const question = async (args: Record<string, unknown>) => JSON.parse((await ask(store, root, [['unused', args]]))[0]!) as UnusedCode

  beforeAll(async () => {
    for (const [file, text] of Object.entries(UNUSED_SYSTEM)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
    files = JSON.parse((await ask(store, root, [['files', {}]]))[0]!) as string[]
    answer = await question({ hidden: [files.indexOf('secret/run.sql')] })
  }, 90_000)

  const found = (name: string) => answer.found.find(one => one.name.toLowerCase() === name)
  const named = (name: string) => answer.named.find(one => one.name.toLowerCase() === name)
  const names = (list: Array<{ in: string | null; name: string }>) => list.map(one => (one.in === null ? one.name : `${one.in}.${one.name}`))

  it('finds the routines, programs and functions that nothing uses, and nothing else', () => {
    // by folder, file and line
    expect(names(answer.found)).toEqual(['island.ts', 'neverWired', 'OLDPROG', 'ONLY_TESTED', 'CLEAN_UP', 'OLD_API.NEVER_CALLED', 'OLD_API.YEARLY', 'well_paid', 'Old.unusedPrivate'])
    expect(answer.foundTotal).toBe(9)
    expect(answer.cut).toBe(false)
  })

  it('does not claim what is called by a name that stands in a table, a list of data or a string, and says where', () => {
    for (const name of ['called_by_name', 'alone_by_name', 'from_the_loader', 'from_the_web', 'calledfromthetable']) expect([name, found(name)]).toEqual([name, undefined])
    expect(named('called_by_name')).toMatchObject({ in: 'OLD_API', what: 'procedure', file: 'db/old_api.pkb', at: { file: 'db/job_table.sql', line: 1 } })
    expect(named('alone_by_name')?.at).toEqual({ file: 'db/job_table.sql', line: 2 })
    expect(named('from_the_web')?.at).toEqual({ file: 'api/orders.ts', line: 2 })
    expect(named('calledfromthetable')?.at).toEqual({ file: 'db/java_jobs.sql', line: 1 })
    // the reader's rules for hidden files do not know a file that is not in the graph
    expect(files).not.toContain('load/jobs.ctl')
    expect(named('from_the_loader')?.at).toEqual({ file: null, line: null })
    expect(answer.namedTotal).toBeGreaterThanOrEqual(5)
  })

  it('says why', () => {
    expect(found('never_called')).toEqual({ name: 'NEVER_CALLED', in: 'OLD_API', what: 'procedure', sort: 'routine', file: 'db/old_api.pkb', line: 3, lines: 4, why: 'nothing_uses', by: null, whole: false })
    // only never_called runs it
    expect(found('clean_up')).toMatchObject({ why: 'only_unused', by: 'NEVER_CALLED', file: 'db/clean_up.sql', whole: true })
    expect(found('only_tested')).toMatchObject({ why: 'only_tests' })
    expect(found('neverwired')).toMatchObject({ what: 'function', why: 'open_unused', whole: false })
    expect(found('island.ts')).toEqual({ name: 'island.ts', in: null, what: 'file', sort: null, file: 'api/island.ts', line: 1, lines: 2, why: 'file_alone', by: null, whole: true })
    expect(found('oldprog')).toMatchObject({ what: 'program', why: 'nothing_uses', whole: true })
  })

  it('knows which routine of a name is meant, and does not take a grant, a comment or a text for people as a use', () => {
    // reports_api.yearly is run, old_api.yearly is not
    expect(names(answer.found.filter(one => one.name === 'YEARLY'))).toEqual(['OLD_API.YEARLY'])
    expect(answer.startable.filter(one => one.name === 'YEARLY').map(one => one.in)).toEqual(['REPORTS_API'])
  })

  it('never claims a trigger, a table or a paragraph of a program', () => {
    for (const name of ['check_salary', 'job_table', 'main-para', 'never-para']) expect([name, found(name), named(name)]).toEqual([name, undefined, undefined])
  })

  it('names the routes, jobs, programs and routines that a list of calls can have', () => {
    expect(answer.startable.map(one => `${one.what} ${one.name}`)).toEqual(expect.arrayContaining(['route GET /orders/:id', 'route POST /reports/old', 'job PAYJOB', 'program PAYROLL', 'program TAXCALC', 'procedure RUN_JOBS', 'procedure CALLED_BY_NAME']))
    const startable = (name: string) => answer.startable.find(one => one.name === name)
    // nothing here asks for the route, or starts the job
    expect(startable('POST /reports/old')).toEqual({ name: 'POST /reports/old', what: 'route', sort: 'route', in: null, file: 'api/server.ts', line: 5, used: false, runs: { name: 'oldReport', file: 'api/orders.ts', line: 2 }, service: '' })
    expect(startable('PAYJOB')).toMatchObject({ sort: 'program', used: false, runs: null })
    expect(startable('PAYROLL')).toMatchObject({ sort: 'program', used: true, service: null })
    // the office is built by itself, so its routes are of another service
    expect(startable('GET /office/keys')).toMatchObject({ file: 'office/src/server.ts', service: 'office' })
    expect(answer.startable.filter(one => one.what === 'script')).toEqual([
      { name: 'digest', what: 'script', sort: 'program', file: 'tools/digest.py', line: 1, in: null, used: true, runs: null, service: null },
      { name: 'rotate_logs', what: 'script', sort: 'program', file: 'tools/rotate_logs.sh', line: 1, in: null, used: true, runs: null, service: null },
    ])
    expect(startable('ALONE_BY_NAME')).toMatchObject({ sort: 'routine', used: true })
    expect(answer.startable.some(one => ['OLDPROG', 'NEVER_CALLED'].includes(one.name))).toBe(false)
    expect(answer.startableTotal).toBe(answer.startable.length)
  })

  it('takes a use in a file that the reader may not see as one, without a word of it', async () => {
    expect([found('from_a_secret'), named('from_a_secret')]).toEqual([undefined, undefined])
    expect(JSON.stringify(answer)).not.toContain('secret/')
    // of a file that is hidden itself nothing is said
    const without = await question({ hidden: [files.indexOf('db/old_api.pkb'), files.indexOf('db/old_api.pks')] })
    expect(names(without.found).some(name => name.startsWith('OLD_API'))).toBe(false)
  })

  it('a dump and a picture of several megabytes are no reason to say that the code was looked at in part, and what the dump names is not claimed', async () => {
    const dump = `CREATE TABLE notes (body text);\n${`INSERT INTO notes VALUES ('nothing to see in this line');\n`.repeat(40_000)}CALL clean_up();\n${`INSERT INTO notes VALUES ('nor in this one');\n`.repeat(20_000)}`
    const beside = [['dumps/notes.dump', dump], ['assets/photo.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]), Buffer.alloc(2 * 1024 * 1024, 7)])]] as const
    for (const [file, content] of beside) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), content)
    }
    try {
      expect(dump.length).toBeGreaterThan(2 * 1024 * 1024)
      const large = await question({ hidden: [files.indexOf('secret/run.sql')] })
      expect(large.cut).toBe(false)
      expect(names(large.found)).toEqual(names(answer.found).filter(name => name !== 'CLEAN_UP'))
    } finally {
      for (const [file] of beside) rmSync(join(root, file))
    }
  })

  it('says when it had no time to look through everything', async () => {
    expect((await question({ maxMs: -1 })).cut).toBe(true)
  })

  it('still looks through the files when the reports of a large repository took long: what is named there is not claimed', () => {
    const late = lookWith(store, root, { reportMs: 2_000, args: { maxMs: 1_900 } })
    expect(late.cut).toBe(false)
    expect(late.found.map(one => one.name.toLowerCase())).not.toContain('from_the_loader')
  }, 30_000)

  it('has minutes for the files of a large repository on a busy machine, since what it does not read is claimed without need', () => {
    const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter(file => file.isFile()).length
    // Two minutes for all of them
    const busy = lookWith(store, root, { stepMs: Math.ceil(120_000 / files) })
    expect(busy.cut).toBe(false)
    expect(busy.found.map(one => one.name.toLowerCase())).not.toContain('from_the_loader')
  }, 30_000)
})

describe.if(hasNode)('files of a web application that nothing imports', () => {
  const web = join(temp, 'web')
  const SYSTEM: Record<string, string> = {
    'package.json': '{ "name": "web", "scripts": { "start": "node src/server.ts", "texts": "bash texts.sh" } }\n',
    'src/server.ts': `import { sorterOf } from './sort'\nconsole.log(sorterOf(['a'])('name'))\n`,
    // The inner function is what the outer one gives back, so it is used where it stands
    'src/sort.ts': `export function sorterOf(columns: string[]) {\n  return function handleSort(column: string) { return columns.includes(column) }\n}\n`,
    // Named by its path in a script, by its name in the settings of the build, and by its path from there
    'texts.sh': '#!/bin/bash\nset -e\nnpx tsx src/extract-texts.ts "$1"\n# npx tsx src/old-texts.ts\n',
    'src/extract-texts.ts': `export function texts() { return 1 }\n`,
    'src/old-texts.ts': `export function oldTexts() { return 1 }\n`,
    'build.config.ts': `export default { worker: { srcDir: 'src', filename: 'sync-worker.ts' }, entry: { login: './src/login/entry.ts' }, other: 'leftover.ts' }\n`,
    'src/sync-worker.ts': `export function sync() { return 2 }\n`,
    'src/login/entry.ts': `export function enter() { return 3 }\n`,
    // A plain name that somebody else's file may have too
    'src/leftover.ts': `export function leftover() { return 4 }\n`,
    'views/start.jsp': `<script\n  src="<cdn:url value='/resources/js/menu.js?rnd=\${release}'/>"></script>\n`,
    'webapp/resources/js/menu.js': `function openMenu() { return 6 }\n`,
    'webapp/resources/js/old-menu.js': `function openOldMenu() {\n  return 7\n}\n`,
    // Found by a tool and by the compiler
    '.preview/main.ts': `export const preview = () => 5\n`,
    'src/window.d.ts': `interface Window { shop: string }\n`,
  }

  it('one that a script or the settings of a build name is not claimed, nor what a function gives back, a tool finds or the compiler reads', async () => {
    for (const [file, text] of Object.entries(SYSTEM)) {
      mkdirSync(dirname(join(web, file)), { recursive: true })
      writeFileSync(join(web, file), text)
    }
    const webStore = join(temp, 'web-store')
    expect(build({ root: web, store: webStore }).last.type).toBe('done')
    const answer = JSON.parse((await ask(webStore, web, [['unused', {}]]))[0]!) as UnusedCode
    expect(answer.found.map(one => one.name)).toEqual(['leftover.ts', 'old-texts.ts', 'old-menu.js'])
    expect(answer.named.map(one => [one.name, one.at])).toEqual([
      ['extract-texts.ts', { file: 'texts.sh', line: 3 }],
      ['sync-worker.ts', { file: 'build.config.ts', line: 1 }],
      ['entry.ts', { file: 'build.config.ts', line: 1 }],
    ])
    // A page asks for its script with the number of the release behind the path, so that no browser shows an old one. The graph has no pages,
    // so no place is said
    const large = lookWith(webStore, web, { unreached: ['webapp/resources/js/menu.js', 'webapp/resources/js/old-menu.js'] })
    expect(large.found.map(one => one.name)).toEqual(['old-menu.js'])
    expect(large.named.map(one => [one.name, one.at])).toEqual([['menu.js', { file: null, line: null }]])
    // How long a file is stays right when the time for all the files was over
    const cut = lookWith(webStore, web, { unreached: ['webapp/resources/js/old-menu.js'], args: { maxMs: -1 } })
    expect(cut.cut).toBe(true)
    expect(cut.found.map(one => [one.name, one.lines])).toEqual([['old-menu.js', 3]])
  }, 60_000)
})

describe.if(hasNode)('a file that is kept by the name of something that it declares', () => {
  const runtime = join(temp, 'runtime')
  const SYSTEM: Record<string, string> = {
    'package.json': '{ "name": "runtime", "scripts": { "start": "node src/server.mjs" } }\n',
    'src/server.mjs': `console.log('up')\n`,
    // Nothing imports it. Its function has the name of a setting of the chart, behind a dot
    'src/check-embed.mjs': `export function create() { return 1 }\n`,
    'deploy/role.yaml': '{{- if .Values.rbac.create -}}\nkind: RoleBinding\n{{- end }}\n',
  }

  it('says which name stands at the place, since it is not the name of the file (#1293)', async () => {
    for (const [file, text] of Object.entries(SYSTEM)) {
      mkdirSync(dirname(join(runtime, file)), { recursive: true })
      writeFileSync(join(runtime, file), text)
    }
    const runtimeStore = join(temp, 'runtime-store')
    expect(build({ root: runtime, store: runtimeStore }).last.type).toBe('done')
    const answer = JSON.parse((await ask(runtimeStore, runtime, [['unused', {}]]))[0]!) as UnusedCode
    expect(answer.named.find(one => one.name === 'check-embed.mjs')?.at).toEqual({ file: 'deploy/role.yaml', line: 1, name: 'create' })
  }, 60_000)
})

describe.if(hasNode)('Go files that only some builds have', () => {
  const module = join(temp, 'go')
  const SYSTEM: Record<string, string> = {
    'go.mod': 'module example.test/scan\n\ngo 1.22\n',
    'cmd/scan/main.go': 'package main\n\nimport "example.test/scan/pkg/resource"\n\nfunc main() { println(resource.Scan()) }\n',
    'pkg/resource/scan.go': 'package resource\n\n// Scan asks the scanner of this system.\nfunc Scan() int { return newScanner() + labels() }\n',
    // By their names
    'pkg/resource/scan_linux.go': 'package resource\n\nfunc newScanner() int { return 1 }\n\nfunc leftFromLinux() int { return 9 }\n',
    'pkg/resource/scan_darwin_arm64.go': 'package resource\n\nfunc newScanner() int { return 2 }\n',
    // By their first lines, the older form too
    'pkg/resource/scan_rest.go': '// Copyright of nobody.\n\n//go:build !linux && !darwin\n\npackage resource\n\nfunc newScanner() int { return 3 }\n',
    'pkg/resource/labels_default.go': '//go:build !slicelabels\n\npackage resource\n\nfunc labels() int { return 4 }\n',
    'pkg/resource/labels_slice.go': '// +build slicelabels\n\npackage resource\n\nfunc labels() int { return 5 }\n',
    // Every build has it, and nothing uses it; what it says further down is no condition
    'pkg/resource/forgotten.go': 'package resource\n\nfunc forgotten() string {\n\treturn `\n//go:build linux\n`\n}\n',
  }

  it('are used by the builds that have them, and code that no build uses is claimed all the same', async () => {
    for (const [file, text] of Object.entries(SYSTEM)) {
      mkdirSync(dirname(join(module, file)), { recursive: true })
      writeFileSync(join(module, file), text)
    }
    const moduleStore = join(temp, 'go-store')
    expect(build({ root: module, store: moduleStore }).last.type).toBe('done')
    const answer = JSON.parse((await ask(moduleStore, module, [['unused', {}]]))[0]!) as UnusedCode
    expect(answer.found.map(one => one.name)).toEqual(['forgotten.go', 'leftFromLinux'])
  }, 60_000)
})

describe.if(hasNode)('a Java service whose objects are written as JSON', () => {
  const shop = join(temp, 'shop')
  const SYSTEM: Record<string, string> = {
    'pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>shop</groupId><artifactId>shop</artifactId><version>1</version></project>\n',
    'src/main/java/shop/Brand.java': `package shop;

import java.util.List;
import java.util.Map;

public class Brand {
    private String logo;
    private boolean isShown;
    private List<String> names;
    private static String table;

    public String getLogo() { return logo; }
    public void setLogo(String logo) { this.logo = logo; }
    public boolean isShown() { return isShown; }
    public List<String> getNames() { return names; }
    public static String getTable() { return table; }
    public String getOldestName() { return names.get(0); }
    private void forgetNames() { names = null; }
}
`,
    'src/main/java/shop/BrandController.java': `package shop;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class BrandController {
    @GetMapping("/brand")
    public Brand brand() { return new Brand(); }
}
`,
  }

  it('the methods that only read or set a field are not claimed, nor is an import, but others are', async () => {
    for (const [file, text] of Object.entries(SYSTEM)) {
      mkdirSync(dirname(join(shop, file)), { recursive: true })
      writeFileSync(join(shop, file), text)
    }
    const shopStore = join(temp, 'shop-store')
    expect(build({ root: shop, store: shopStore }).last.type).toBe('done')
    const answer = JSON.parse((await ask(shopStore, shop, [['unused', {}]]))[0]!) as UnusedCode
    // no library asks an object for what belongs to its class, and `oldestName` is no field
    expect(answer.found.map(one => [one.name, one.what])).toEqual([['getTable', 'method'], ['getOldestName', 'method'], ['forgetNames', 'method']])
  }, 60_000)
})

describe.if(hasNode)('a program in C, whose macros and tables name what they use', () => {
  const radio = join(temp, 'radio')
  const SYSTEM: Record<string, string> = {
    // the list of messages does not include the file that declares them: whoever includes the list does
    'include/messages_types.h': `#pragma once
typedef struct paging_req_s {
  int id;
} paging_req_t;

typedef struct old_req_s {
  int id;
} old_req_t;
`,
    // of the one enum a value is used, and of the other nothing
    'include/elements.h': `#pragma once
enum paging_elements { PAGING_CAUSE = 1, PAGING_AREA = 2 };

enum old_elements { OLD_CAUSE = 1, OLD_AREA = 2 };
`,
    'src/session.hpp': `#pragma once
class Session {
 public:
  Session();
  ~Session();
  Session& operator=(const Session&) = delete;
  void open();
};
`,
    'src/session.cpp': `#include "session.hpp"
#include "../include/elements.h"

Session::Session() {}
Session::~Session() {}
void Session::open() {
  int element = PAGING_AREA;
  (void)element;
}
extern "C" int open_session() {
  Session session;
  session.open();
  return 0;
}
`,
    'include/messages_def.h': 'MESSAGE_DEF(PAGING_REQ, paging_req_t, paging_req)\n',
    'src/answers.h': `#pragma once
int answer_paging(int id);
int answer_detach(int id);
int forgotten_answer(int id);
/* forgotten_answer(1) was the first one */
`,
    'src/answers.c': `#include "answers.h"

int answer_paging(int id) {
  return id + 1;
}

int answer_detach(int id) {
  return id + 2;
}

int forgotten_answer(int id) {
  return id + 3;
}
`,
    'src/main.c': `#include "../include/messages_types.h"

extern int answer_paging(int);
int run(int id);
int open_session(void);

#define ON(name, handler) register_answer(#name, (void*)handler)

int register_answer(const char* name, void* handler);

int main(void) {
  ON(paging, answer_paging);
  return run(1) + open_session();
}
`,
    'src/table.c': `typedef int (*answer_t)(int);

static answer_t answers[] = {
    (answer_t)&answer_detach,
};

int run(int id) { return answers[0](id); }
`,
  }

  it('claims what stands nowhere but where it is declared, and says where the others are named', async () => {
    for (const [file, text] of Object.entries(SYSTEM)) {
      mkdirSync(dirname(join(radio, file)), { recursive: true })
      writeFileSync(join(radio, file), text)
    }
    const radioStore = join(temp, 'radio-store')
    expect(build({ root: radio, store: radioStore }).last.type).toBe('done')
    const answer = JSON.parse((await ask(radioStore, radio, [['unused', {}]]))[0]!) as UnusedCode
    expect(answer.found.map(one => one.name)).toEqual(['old_elements', 'old_req_t', 'forgotten_answer'])
    expect(answer.named.map(one => [one.name, one.at])).toEqual([
      // Kept by one of its values, and a file by a function of it: the place says which name stands there (#1293)
      ['paging_elements', { file: 'src/session.cpp', line: 7, name: 'PAGING_AREA' }],
      ['paging_req_t', { file: 'include/messages_def.h', line: 1 }],
      ['answer_paging', { file: 'src/main.c', line: 12 }],
      ['session.cpp', { file: 'src/main.c', line: 13, name: 'open_session' }],
    ])
  }, 60_000)
})

describe.if(hasNode)('for a caller that looks at each piece afterwards (SCN-5)', () => {
  const shop = join(temp, 'pieces')
  const SHOP: Record<string, string> = {
    'package.json': '{ "name": "shop", "main": "src/index.ts" }\n',
    'src/index.ts': "export { passedOn } from './sums.ts'\nimport { total } from './sums.ts'\nconsole.log(total([1]))\n",
    'src/sums.ts': `export function total(all: number[]): number {
  return all.reduce((a, b) => a + b, 0)
}

export function triedOnly(n: number): number {
  return n + 1
}

export function passedOn(n: number): number {
  return n + 2
}

export function usedAndTried(n: number): number {
  return n + 3
}

export const twice = (n: number): number => usedAndTried(usedAndTried(n))
console.log(twice(2))
`,
    'test/sums.test.ts': "import { passedOn, triedOnly, usedAndTried } from '../src/sums.ts'\n\ntest('sums', () => {\n  triedOnly(1)\n  passedOn(1)\n  usedAndTried(1)\n})\n",
    // Nothing in the code reaches this file: a list of settings names one of its functions
    'web/settings.yaml': 'context:\n  - web.context.opening_times\n',
    'web/context.py': 'def opening_times(request):\n    return {"opening": helped()}\n\n\ndef helped():\n    return "10 to 17"\n\n\ndef closing_days(request):\n    return {"closed": []}\n',
    'composer.json': '{ "autoload": { "files": ["app/helpers.php"] } }\n',
    'app/helpers.php': "<?php\n\nfunction short_day($day)\n{\n    return $day->format('j. n.');\n}\n\nfunction card_number($id)\n{\n    return 'K' . $id;\n}\n",
    'views/list.blade.php': '<table>\n  <tr><td>{{ short_day($one->day) }}</td></tr>\n</table>\n',
  }

  it('lists the pieces of a file that only a name keeps, and what only tests use, and else neither', async () => {
    for (const [file, text] of Object.entries(SHOP)) {
      mkdirSync(dirname(join(shop, file)), { recursive: true })
      writeFileSync(join(shop, file), text)
    }
    const shopStore = join(temp, 'pieces-store')
    expect(build({ root: shop, store: shopStore }).last.type).toBe('done')
    const [usual, review] = (await ask(shopStore, shop, [['unused', {}], ['unused', { forReview: true }]])).map(one => JSON.parse(one!) as UnusedCode)
    const listed = (answer: UnusedCode) => answer.found.map(one => [one.file, one.name, one.why, one.whole])
    expect(listed(usual!)).toEqual([])
    expect(listed(review!)).toEqual([
      ['app/helpers.php', 'card_number', 'nothing_uses', false],
      ['src/sums.ts', 'triedOnly', 'only_tests', false],
      ['web/context.py', 'closing_days', 'nothing_uses', false],
    ])
    for (const answer of [usual!, review!]) expect(answer.named.map(one => [one.file, one.at.file, one.at.name])).toEqual([['app/helpers.php', 'views/list.blade.php', 'short_day'], ['web/context.py', 'web/settings.yaml', 'opening_times']])
  }, 60_000)
})

describe.if(hasNode)('a method of Go that a library can call', () => {
  const server = join(temp, 'server')

  it('is not said to be used by nothing', async () => {
    mkdirSync(server, { recursive: true })
    writeFileSync(join(server, 'go.mod'), 'module example.test/server\n\ngo 1.23\n')
    writeFileSync(join(server, 'main.go'), `package main

import "github.com/jessevdk/go-flags"

type views []string

func (v *views) UnmarshalFlag(value string) error { *v = append(*v, value); return nil }

func (v *views) forget() { *v = nil }

type options struct {
	Views views `+'`long:"views"`'+`
}

func main() {
	var read options
	_, _ = flags.Parse(&read)
}
`)
    const serverStore = join(temp, 'server-store')
    expect(build({ root: server, store: serverStore }).last.type).toBe('done')
    const answer = JSON.parse((await ask(serverStore, server, [['unused', {}]]))[0]!) as UnusedCode
    expect(answer.found.map(one => [one.name, one.why])).toEqual([['UnmarshalFlag', 'open_unused'], ['forget', 'nothing_uses']])
  }, 60_000)
})

describe.if(hasNode)('what a language calls without a name', () => {
  // Each file has a class that `use.*` makes one of, with methods that the language calls by itself and one that nobody calls
  const FILES: Record<string, string> = {
    'cs/Entity.cs': `namespace Shop;
public class Entity
{
    private int id;
    ~Entity() { id = 0; }
    public static bool operator ==(Entity left, Entity right) { return Equals(left, right); }
    public static bool operator !=(Entity left, Entity right) { return !(left == right); }
    public static implicit operator int(Entity one) { return one.id; }
    public void Deconstruct(out int first) { first = id; }
    public System.Collections.IEnumerator GetEnumerator() { yield return id; }
    public int Forgotten() { return id; }
}
`,
    'cs/Use.cs': `namespace Shop;
public class Use
{
    public static void Main()
    {
        var one = new Entity();
        if (one != null) { int id = one; foreach (var part in one) System.Console.WriteLine(part); }
    }
}
`,
    'kt/Money.kt': `package shop
class Money(val cents: Int) {
    @Suppress("unused")
    operator fun plus(other: Money): Money { return Money(cents + other.cents) }
    fun forgotten(): Int { return cents }
}
`,
    'kt/Use.kt': 'package shop\nfun main() {\n    val one = Money(1)\n    println(one + one)\n}\n',
    'rb/money.rb': `class Money
  def initialize(cents)
    @cents = cents
  end
  def [](index)
    @cents + index
  end
  def each
    yield @cents
  end
  def forgotten
    @cents
  end
end
`,
    'rb/use.rb': "require_relative 'money'\none = Money.new(1)\nputs one[0]\nfor part in one do puts part end\n",
    'scala/Money.scala': `package shop
class Money(val cents: Int) {
  def apply(index: Int): Int = { cents + index }
  def unary_- : Money = { new Money(0 - cents) }
  def forgotten(): Int = { cents }
}
object Main {
  def main(args: Array[String]): Unit = {
    val one = new Money(1)
    println((-one)(0))
  }
}
`,
    'dart/money.dart': `class Money {
  final int cents;
  Money(this.cents);
  int operator [](int index) { return cents + index; }
  int forgotten() { return cents; }
}
`,
    'dart/main.dart': "import 'money.dart';\nvoid main() {\n  final one = Money(1);\n  print(one[0]);\n}\n",
  }

  it('claims no operator, conversion, constructor or method that a loop asks for, and still what is forgotten (#1306)', async () => {
    const languages = join(temp, 'languages')
    for (const [file, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(languages, file)), { recursive: true })
      writeFileSync(join(languages, file), text)
    }
    const languagesStore = join(temp, 'languages-store')
    expect(build({ root: languages, store: languagesStore }).last.type).toBe('done')
    const answer = JSON.parse((await ask(languagesStore, languages, [['unused', {}]]))[0]!) as UnusedCode
    expect(answer.found.map(one => `${one.file} ${one.name}`)).toEqual(['cs/Entity.cs Forgotten', 'dart/money.dart forgotten', 'kt/Money.kt forgotten', 'rb/money.rb forgotten', 'scala/Money.scala forgotten'])
  }, 60_000)
})
