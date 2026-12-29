/** Projects, their versions, their files, and what is different between two versions. */
import { randomUUID } from 'node:crypto'
import { API, codeOf, editor, member, owner, refusal, viewer } from '../people.ts'
import { must, same, short, type Scenario } from '../scenario.ts'
import { at, cleanLater, fixture, project, save, studio, type Project, type TextFile } from '../studio.ts'

const HEAD = (more = ''): TextFile => ({ path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: scenario\nversion: "0.1.0"\ntitle: Scenario\nowner: role:finance-lead\n${more}` })
const skill = (id: string, text = 'Know-how.'): TextFile => ({ path: `skills/${id}/SKILL.md`, content: `---\nname: ${id}\ndescription: Something to know\n---\n${text}\n` })
const create = async (body: unknown, more = {}) => (await owner()).ask<Project>(`${await studio()}/projects`, { method: 'POST', body, ...more })
const kept = async (answer: Awaited<ReturnType<typeof create>>) => {
  if (answer.body?.id) cleanLater(answer.body.id)
  return answer
}
const file = async (id: string, version: number, path: string) => (await owner()).take<{ content: string; sizeBytes: number }>(`${await at(id)}/versions/${version}/file?path=${encodeURIComponent(path)}`)

/** Titles that a person or a program could send, and whether Studio takes them. */
const TITLES: Array<[id: string, what: string, title: unknown, isTaken: boolean]> = [
  ['PRJ-101', 'one letter', 'x', true],
  ['PRJ-102', '200 letters, the most', 'x'.repeat(200), true],
  ['PRJ-103', '201 letters', 'x'.repeat(201), false],
  ['PRJ-104', 'nothing', '', false],
  ['PRJ-105', 'only spaces', '     ', false],
  ['PRJ-106', 'no text but a number', 42, false],
  ['PRJ-107', 'null', null, false],
  ['PRJ-108', 'Arabic with its own marks of direction', 'مشروع استرداد الأموال', true],
  ['PRJ-109', 'a hidden sign that turns the direction of the text round', 'invoice\u202Efdp.exe', false],
  ['PRJ-110', 'a line break', 'first\nsecond', false],
  ['PRJ-111', 'a NUL character', 'a\u0000b', false],
  ['PRJ-112', 'HTML with a script', '<script>alert(1)</script><img src=x onerror=alert(1)>', true],
  ['PRJ-113', 'emoji of several signs (family, flag, skin colour)', '👨‍👩‍👧‍👦 🇩🇪 👍🏽', true],
  ['PRJ-115', 'a formula of a spreadsheet', '=HYPERLINK("http://evil.example","x")', true],
  ['PRJ-116', 'a sentence of SQL', "'); drop table studio_projects; --", true],
]

const titles: Scenario[] = TITLES.map(([id, what, title, isTaken]) => ({
  id, area: 'projects', kind: /HTML|SQL|hidden|formula/.test(what) ? 'Security' : 'Boundary', priority: 'P1',
  title: `Title of a project: ${what}`,
  steps: `Make a project with this title: ${short(title, 60)}. Read it again, alone and in the list.`,
  expected: isTaken ? 'It is made, and the title comes back exactly as it was typed.' : '400 validation_failed that names the field. No project is made.',
  async run() {
    const answer = await kept(await create({ title }))
    if (!isTaken) return refusal(answer, 400, what)
    must(answer.status === 201, `${answer.status} ${short(answer.text)}`)
    const read = await (await owner()).take<Project>(await at(answer.body.id))
    same(read.title, title, 'the title')
    const list = await (await owner()).take<{ projects: Project[] }>(`${await studio()}/projects`)
    must(list.projects.some(p => p.id === read.id && p.title === title), 'it is not in the list')
    return '201, the same title alone and in the list'
  },
}))

/** Names of files, and whether a package can have them. */
const PATHS: Array<[id: string, what: string, path: string, isTaken: boolean]> = [
  ['FIL-101', 'a way out of the folder', '../../etc/passwd', false],
  ['FIL-102', 'an absolute path', '/etc/passwd', false],
  ['FIL-103', 'a path of Windows', 'agents\\reader.yaml', false],
  ['FIL-104', 'capital letters', 'agents/Reader.yaml', false],
  ['FIL-105', 'a name that Windows cannot have', 'agents/con.yaml', false],
  ['FIL-106', 'an unknown folder', 'secrets/key.yaml', false],
  ['FIL-107', 'a dot in front', '.env', false],
  ['FIL-108', 'an emoji', 'agents/😀.yaml', false],
  ['FIL-109', 'letters that look like others (Cyrillic а)', 'agents/reаder.yaml', false],
  ['FIL-110', 'an id with 64 signs', `agents/${'a'.repeat(64)}.yaml`, true],
  ['FIL-111', 'an id with 65 signs', `agents/${'a'.repeat(65)}.yaml`, false],
  ['FIL-112', 'two slashes', 'agents//reader.yaml', false],
  ['FIL-113', 'a NUL character', 'agents/a\u0000.yaml', false],
  ['FIL-114', 'the word that JavaScript keeps for itself', 'agents/__proto__.yaml', false],
  ['FIL-115', 'the word "constructor"', 'agents/constructor.yaml', false],
  ['FIL-116', 'a path of 1,001 signs', 'a'.repeat(1_001), false],
]
const paths: Scenario[] = PATHS.map(([id, what, path, isTaken]) => ({
  id, area: 'files', kind: 'Security', priority: 'P1', title: `Name of a file: ${what}`,
  steps: `Save a file with the name ${short(path, 60)} in a project.`,
  expected: isTaken ? 'It is saved and can be read again.' : '400, and the answer names the file. The project keeps its version.',
  async run() {
    const { id: projectId } = await project([HEAD()])
    const answer = await save(await owner(), projectId, 1, [{ path, content: 'id: x\n' }])
    if (!isTaken) {
      const said = refusal(answer, 400, what)
      same((await (await owner()).take<Project>(await at(projectId))).version, 1, 'the version after a refusal')
      return said
    }
    must(answer.status === 201 || answer.status === 200, `${answer.status} ${short(answer.text)}`)
    same((await file(projectId, 2, path)).content, 'id: x\n', 'the file')
    return 'saved and read again'
  },
}))

/** Contents of a file, and what has to come of them. */
const bomb = `a: &a [x,x,x,x,x,x,x,x,x]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]\nc: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]\nd: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]\ne: [*d,*d,*d,*d,*d,*d,*d,*d,*d]\n`
const CONTENTS: Array<[id: string, what: string, content: string, isTaken: boolean]> = [
  ['FIL-201', 'YAML that explodes when it is read (a "billion laughs")', bomb, false],
  ['FIL-202', 'a tag that runs code in some programs', 'id: !!python/object/apply:os.system ["id"]\n', false],
  ['FIL-203', 'the same field twice', 'id: a\nid: b\n', false],
  ['FIL-204', 'a second document', 'id: a\n---\nid: b\n', false],
  ['FIL-205', 'lists in lists, 5,000 deep', `x: ${'['.repeat(5_000)}${']'.repeat(5_000)}\n`, false],
  ['FIL-206', 'nothing at all', '', false],
  ['FIL-207', 'only a comment', '# to be written\n', false],
  ['FIL-208', 'a list where fields belong', '- a\n- b\n', true],
  ['FIL-209', 'line ends of Windows', 'id: x\r\ntitle: Reader\r\n', true],
  ['FIL-210', 'a mark for the order of bytes at the beginning', '\uFEFFid: x\ntitle: Reader\n', true],
  ['FIL-211', 'a NUL character', 'id: x\ntitle: "a\u0000b"\n', false],
  ['FIL-212', 'a field named __proto__', 'id: x\n__proto__: { polluted: true }\nconstructor: { prototype: { polluted: true } }\n', true],
  ['FIL-213', 'a tab at the beginning of a line', 'id: x\n\ttitle: Reader\n', false],
  ['FIL-214', 'exactly 1 MB', `id: x\n# ${'a'.repeat(1024 * 1024 - 9)}\n`, true],
  ['FIL-215', 'one byte more than 1 MB', `id: x\n# ${'a'.repeat(1024 * 1024 - 8)}\n`, false],
  ['FIL-216', 'numbers that YAML would change', 'id: x\ntitle: 1.10\nversion: 0123\n', true],
]
const contents: Scenario[] = CONTENTS.map(([id, what, content, isTaken]) => ({
  id, area: 'files', kind: /explodes|tag|proto|deep/.test(what) ? 'Security' : 'Boundary', priority: 'P1', title: `Content of a file: ${what}`,
  steps: 'Save an agent with this content, and read the file again.',
  expected: isTaken ? 'It is saved as a draft and comes back byte for byte.' : '400 with the reason and the file, in less than 5 seconds. Nothing is saved.',
  async run() {
    const { id: projectId } = await project([HEAD()])
    const answer = await save(await owner(), projectId, 1, [{ path: 'agents/x.yaml', content }])
    must(answer.ms < 5_000, `it took ${Math.round(answer.ms)} ms`)
    must((({}) as Record<string, unknown>).polluted === undefined, 'the prototype of all objects was changed')
    if (!isTaken) {
      const said = refusal(answer, 400, what)
      const [problem] = (answer.body?.error?.details?.files ?? []) as Array<{ file: string; code: string; line?: number }>
      must(problem?.file === 'agents/x.yaml' || answer.body?.error?.details, `the answer does not name the file: ${short(answer.text)}`)
      return `${said}${problem ? ` ${problem.code}${problem.line ? ` in line ${problem.line}` : ''}` : ''}`
    }
    must(answer.status < 300, `${answer.status} ${short(answer.text)}`)
    must((await file(projectId, 2, 'agents/x.yaml')).content === content, 'the text came back changed')
    return 'saved, and the same bytes come back'
  },
}))

const versions: Scenario[] = [
  {
    id: 'PRJ-001', area: 'projects', kind: 'Function', priority: 'P0', title: 'From nothing to a project, a new name, deleted and brought back',
    steps: 'Make a project with the refund example, rename it, delete it, look for it among the deleted ones, bring it back.',
    expected: 'Each step shows in the next read. A deleted project answers 404 with who deleted it. All files are there after it was brought back.',
    async run() {
      const who = await owner()
      const files = fixture('refund')
      const { id } = await project(files)
      await who.take(await at(id), { method: 'PATCH', body: { title: 'Renamed', description: 'For the shop' } })
      same((await who.take<Project>(await at(id))).title, 'Renamed', 'the new title')
      same((await who.take<Project>(await at(id))).version, 1, 'a new name is no new version')
      must((await who.ask(await at(id), { method: 'DELETE' })).status === 204, 'not deleted')
      const gone = await who.ask(await at(id))
      must(gone.status === 404 && gone.body.error.details?.reason === 'project_deleted', short(gone.text))
      const deleted = await who.take<{ projects: Project[] }>(`${await studio()}/projects?deleted=true`)
      must(deleted.projects.some(p => p.id === id), 'not in the list of deleted ones')
      await who.take(await at(id, '/bring-back'), { method: 'POST', body: {} })
      const list = await who.take<{ files: unknown[] }>(await at(id, '/versions/1/files'))
      same(list.files.length, files.length, 'files after it was brought back')
      return `${files.length} files, renamed, deleted, brought back`
    },
  },
  {
    id: 'PRJ-002', area: 'projects', kind: 'Concurrency', priority: 'P1', title: 'The same request to make a project, sent five times at once',
    steps: 'Send the same new project five times at the same moment with one Idempotency-Key, as a browser does after a lost answer.',
    expected: 'One project. All answers name it, or say that the first one is still being worked on.',
    async run() {
      const key = randomUUID()
      const title = `Once ${key}`
      const answers = await Promise.all(Array.from({ length: 5 }, () => create({ title }, { headers: { 'idempotency-key': key } })))
      const ids = new Set(answers.filter(a => a.status === 201).map(a => a.body.id))
      ids.forEach(cleanLater)
      const { projects } = await (await owner()).take<{ projects: Project[] }>(`${await studio()}/projects`)
      const there = projects.filter(p => p.title === title)
      must(there.length === 1 && ids.size === 1, `${there.length} projects, ${ids.size} ids, statuses ${answers.map(a => a.status).join(' ')}`)
      return `one project; statuses ${answers.map(a => a.status).join(' ')}`
    },
  },
  {
    id: 'PRJ-003', area: 'projects', kind: 'Negative', priority: 'P2', title: 'One Idempotency-Key for two different projects',
    steps: 'Make a project with a key, then another one with another title and the same key.',
    expected: 'The second request is refused, and never answered with the first project.',
    async run() {
      const headers = { 'idempotency-key': randomUUID() }
      await kept(await create({ title: 'First of two' }, { headers }))
      const second = await kept(await create({ title: 'Second of two' }, { headers }))
      must(second.status >= 400, `${second.status} ${short(second.text)}`)
      return refusal(second, [400, 409, 422], 'the second one')
    },
  },
  {
    id: 'PRJ-004', area: 'projects', kind: 'Function', priority: 'P1', title: 'A new project from an old one takes the files and leaves the rest',
    steps: 'Save three versions of a project, and make a new project from version 2.',
    expected: 'The new project has version 1 with exactly the files of version 2, and no older versions.',
    async run() {
      const who = await owner()
      const { id } = await project([HEAD(), skill('one')])
      await save(who, id, 1, [skill('two')])
      await save(who, id, 2, [skill('three')])
      const copy = await kept(await create({ title: 'Copy', from: { projectId: id, version: 2 } }))
      must(copy.status === 201, short(copy.text))
      const paths = (await who.take<{ files: Array<{ path: string }> }>(await at(copy.body.id, '/versions/1/files'))).files.map(f => f.path).sort()
      same(paths, ['agent-package.yaml', 'skills/one/SKILL.md', 'skills/two/SKILL.md'], 'the files')
      return 'version 1 with the three files of version 2'
    },
  },
  {
    id: 'PRJ-005', area: 'projects', kind: 'Negative', priority: 'P2', title: 'A copy of a version that does not exist, of a deleted project, and with files beside it',
    steps: 'Make a project from version 99, from a deleted project, and from a project with files in the same request.',
    expected: 'Each is refused with a sentence, and no project is made.',
    async run() {
      const who = await owner()
      const { id } = await project([HEAD()])
      const { id: gone } = await project([HEAD()])
      await who.ask(await at(gone), { method: 'DELETE' })
      return [
        refusal(await kept(await create({ title: 'x', from: { projectId: id, version: 99 } })), [400, 404], 'version 99'),
        refusal(await kept(await create({ title: 'x', from: { projectId: gone, version: 1 } })), [400, 404], 'deleted'),
        refusal(await kept(await create({ title: 'x', from: { projectId: id, version: 1 }, files: [HEAD()] })), 400, 'both'),
      ].join(', ')
    },
  },
  {
    id: 'VER-001', area: 'versions', kind: 'Concurrency', priority: 'P0', title: 'Two people change different files at the same moment',
    steps: 'The owner and an editor both save on version 1, each another file.',
    expected: 'Both changes are in the newest version, and the second answer says that they were joined.',
    async run() {
      const { id } = await project([HEAD()])
      const [a, b] = await Promise.all([save(await owner(), id, 1, [skill('from-owner')]), save(await editor(), id, 1, [skill('from-editor')])])
      must(a.status < 300 && b.status < 300, `${a.status} ${b.status} ${short(b.text)}`)
      const { files } = await (await owner()).take<{ files: Array<{ path: string }> }>(await at(id, '/versions/3/files'))
      same(files.map(f => f.path).sort(), ['agent-package.yaml', 'skills/from-editor/SKILL.md', 'skills/from-owner/SKILL.md'], 'the files')
      must([a, b].filter(x => x.body.joined).length === 1, 'nobody was told that two changes were joined')
      return 'version 3 has both files, one answer says joined'
    },
  },
  {
    id: 'VER-002', area: 'versions', kind: 'Concurrency', priority: 'P0', title: 'Two people change the same field',
    steps: 'Both save on version 1, each another title of the package.',
    expected: 'One is saved. The other gets 409 with the place, the old value and both new ones. Nothing is overwritten.',
    async run() {
      const { id } = await project([HEAD()])
      const text = (title: string) => ({ ...HEAD(), content: HEAD().content.replace('title: Scenario', `title: ${title}`) })
      const answers = await Promise.all([save(await owner(), id, 1, [text('By the owner')]), save(await editor(), id, 1, [text('By the editor')])])
      const [won] = answers.filter(a => a.status < 300)
      const [lost] = answers.filter(a => a.status === 409)
      must(won && lost, `statuses ${answers.map(a => a.status).join(' ')}`)
      const { reason, conflicts } = lost.body.error.details
      must(reason === 'same_place_changed' && conflicts[0].file === 'agent-package.yaml' && conflicts[0].base === 'Scenario', short(lost.body.error.details))
      return `one saved, one 409 at ${conflicts[0].file} ${conflicts[0].path.join('.')}`
    },
  },
  {
    id: 'VER-003', area: 'versions', kind: 'Concurrency', priority: 'P0', title: 'Twenty saves at the same moment lose nothing',
    steps: 'Four people save five new files each, all on version 1 and all at once.',
    expected: 'All 20 files are in the newest version, and the numbers of the versions run on without a gap or a double.',
    async run() {
      const { id } = await project([HEAD()])
      const people = [await owner(), await editor(), await member(), await owner()]
      const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => save(people[i % 4]!, id, 1, [skill(`number-${i}`)])))
      const bad = answers.filter(a => a.status >= 300)
      must(bad.length === 0, `${bad.length} failed: ${short(bad[0]?.text)}`)
      const numbers = answers.map(a => a.body.version.version as number).sort((a, b) => a - b)
      same(numbers, Array.from({ length: 20 }, (_, i) => i + 2), 'the numbers')
      const { files } = await (await owner()).take<{ files: unknown[] }>(await at(id, '/versions/21/files'))
      same(files.length, 21, 'the files')
      return '20 of 20 saved, versions 2 to 21, 21 files'
    },
  },
  {
    id: 'VER-004', area: 'versions', kind: 'Function', priority: 'P1', title: 'A save that changes nothing makes no version',
    steps: 'Save the same file again with the same content, twice.',
    expected: '"saved": false, and the version stays 1.',
    async run() {
      const { id } = await project([HEAD()])
      const [a, b] = [await save(await owner(), id, 1, [HEAD()]), await save(await owner(), id, 1, [HEAD()])]
      must(a.body.saved === false && b.body.saved === false && a.body.version.version === 1, short(a.text))
      return 'saved: false, version 1'
    },
  },
  {
    id: 'VER-005', area: 'versions', kind: 'Negative', priority: 'P1', title: 'A save on a version that is not there yet',
    steps: 'Save on version 99 of a project with one version, then on version 0, -1, 1.5 and "1".',
    expected: 'Each is refused with a sentence, and nothing is saved.',
    async run() {
      const { id } = await project([HEAD()])
      const who = await owner()
      const said: string[] = []
      for (const base of [99, 0, -1, 1.5, '1', null]) said.push(refusal(await save(who, id, base as number, [skill('x')]), [400, 404, 409], `base ${base}`))
      same((await who.take<Project>(await at(id))).version, 1, 'the version')
      return said.join(', ')
    },
  },
  {
    id: 'VER-006', area: 'versions', kind: 'Data integrity', priority: 'P0', title: 'An old version comes back exactly, and nothing between is lost',
    steps: 'Save five versions, restore the second, and read all six.',
    expected: 'Version 6 has the files of version 2, byte for byte. Versions 3 to 5 stay as they were.',
    async run() {
      const who = await owner()
      const { id } = await project([HEAD(), skill('a', 'one')])
      for (let v = 1; v < 5; v++) await save(who, id, v, [skill('a', `text ${v + 1}`), skill(`extra-${v}`)])
      const restored = await who.ask(await at(id, '/versions/2/restore'), { method: 'POST', body: { base: 5 } })
      must(restored.status < 300, short(restored.text))
      const files = async (v: number) => (await who.take<{ files: Array<{ path: string; sha256: string }> }>(await at(id, `/versions/${v}/files`))).files.map(f => `${f.path} ${f.sha256}`).sort()
      same(await files(6), await files(2), 'version 6 and version 2')
      same((await files(5)).length, 6, 'files of version 5')
      const stale = await who.ask(await at(id, '/versions/1/restore'), { method: 'POST', body: { base: 5 } })
      must(stale.status === 409 && stale.body.error.details.reason === 'newer_version', short(stale.text))
      return 'version 6 equals version 2; a restore on an old look gets 409 newer_version'
    },
  },
  {
    id: 'VER-007', area: 'versions', kind: 'Concurrency', priority: 'P1', title: 'One deletes a file while the other changes it',
    steps: 'On version 1 the owner deletes a file, and an editor changes a line in it.',
    expected: 'The second save gets 409 that says who did what. The file is not lost and does not come back by itself.',
    async run() {
      const { id } = await project([HEAD(), skill('shared')])
      const first = await save(await owner(), id, 1, [], { deleted: ['skills/shared/SKILL.md'] })
      must(first.status < 300, short(first.text))
      const second = await save(await editor(), id, 1, [skill('shared', 'Changed.')])
      must(second.status === 409, `${second.status} ${short(second.text)}`)
      same(second.body.error.details.conflicts[0].what, 'deleted_by_them', 'what happened')
      return '409 deleted_by_them'
    },
  },
  {
    id: 'VER-008', area: 'versions', kind: 'Negative', priority: 'P2', title: 'One save that deletes a file and writes it',
    steps: 'Send a file in "files" and the same path in "deleted"; delete a file that is not there; send the same file twice.',
    expected: 'Contradictions are refused and named. Nothing is half saved.',
    async run() {
      const { id } = await project([HEAD(), skill('a')])
      const who = await owner()
      const both = await save(who, id, 1, [skill('a', 'new')], { deleted: ['skills/a/SKILL.md'] })
      const twice = await save(who, id, 1, [skill('b', '1'), skill('b', '2')])
      const missing = await save(who, id, 1, [], { deleted: ['skills/nothing/SKILL.md'] })
      const said = [refusal(both, 400, 'both'), refusal(twice, 400, 'twice'), `missing ${missing.status} saved ${missing.body?.saved}`]
      same((await who.take<Project>(await at(id))).version, 1, 'the version')
      return said.join(', ')
    },
  },
  {
    id: 'VER-009', area: 'versions', kind: 'Boundary', priority: 'P1', title: 'A package with 2,000 files, and one more',
    steps: 'Save 2,000 files in one project, then one more.',
    expected: '2,000 are saved in one request in less than 20 seconds. The next one is refused and says that 2,000 is the most.',
    async run() {
      const { id } = await project([HEAD()])
      const many = await save(await owner(), id, 1, Array.from({ length: 1_999 }, (_, i) => skill(`s-${i}`)))
      must(many.status < 300 && many.ms < 20_000, `${many.status} after ${Math.round(many.ms)} ms ${short(many.text)}`)
      const more = await save(await owner(), id, 2, [skill('one-more')])
      return `2,000 files in ${Math.round(many.ms)} ms; one more ${refusal(more, [400, 409, 422], 'one more')}`
    },
  },
  {
    id: 'VER-010', area: 'versions', kind: 'Function', priority: 'P1', title: 'Changes of one sitting are one line, those of two people are not',
    steps: 'The owner saves three times, an editor once, the owner once more. Read the list of sittings.',
    expected: 'Three lines after the first version: 1, 1 and 3 or 4 changes, with the right names.',
    async run() {
      const { id } = await project([HEAD()])
      const [o, e] = [await owner(), await editor()]
      for (let v = 1; v < 4; v++) await save(o, id, v, [skill(`o-${v}`)])
      await save(e, id, 4, [skill('e')])
      await save(o, id, 5, [skill('o-last')])
      const { sittings } = await o.take<{ sittings: Array<{ last: { author: { name: string } }; versions: number }> }>(await at(id, '/sittings'))
      same(sittings.map(s => `${s.last.author.name} ${s.versions}`), ['Olivia Owner 1', 'Eddie Editor 1', 'Olivia Owner 4'], 'the lines')
      return sittings.map(s => `${s.last.author.name}: ${s.versions}`).join(', ')
    },
  },
  {
    id: 'VER-011', area: 'versions', kind: 'Negative', priority: 'P2', title: 'Pages of a list with impossible limits',
    steps: 'Read the versions with limit 0, -1, 501, "many", 1e3 and before 0.',
    expected: '400 for each. limit=500 works.',
    async run() {
      const { id } = await project([HEAD()])
      const who = await owner()
      const said: string[] = []
      for (const query of ['limit=0', 'limit=-1', 'limit=501', 'limit=many', 'before=0', 'before=99999999999999999999', 'unknown=1']) said.push(`${query} ${refusal(await who.ask(await at(id, `/versions?${query}`)), 400, query)}`)
      must((await who.ask(await at(id, '/versions?limit=500'))).status === 200, 'limit=500 fails')
      return said.join(', ')
    },
  },
  {
    id: 'VER-012', area: 'versions', kind: 'Security', priority: 'P1', title: 'A body that is no JSON, too large, or of another type',
    steps: 'Send broken JSON, an empty body, 33 MB, a form, JSON with another charset, and an unknown field.',
    expected: '400, 413 or 415 with a code. Never 500, and the service answers right after it.',
    async run() {
      const { id } = await project([HEAD()])
      const who = await owner()
      const path = await at(id, '/versions')
      const send = (raw: string, headers = {}) => who.ask(path, { method: 'POST', raw, headers })
      const said = [
        refusal(await send('{"base":1,'), 400, 'broken'),
        refusal(await send(''), [400, 415], 'empty'),
        refusal(await who.ask(`${API}${path}`, { method: 'POST', raw: `{"base":1,"message":"${'x'.repeat(33 * 1024 * 1024)}"}` }), 413, '33 MB'),
        refusal(await send('base=1', { 'content-type': 'application/x-www-form-urlencoded' }), 415, 'a form'),
        refusal(await send('{"base":1,"admin":true}'), 400, 'an unknown field'),
        refusal(await send('[1,2,3]'), 400, 'a list'),
      ]
      must((await who.ask(await at(id))).status === 200, 'the service does not answer after it')
      return said.join(', ')
    },
  },
  {
    id: 'CMP-001', area: 'compare', kind: 'Function', priority: 'P0', title: 'A raised limit is named as a risk, first of all changes',
    steps: 'In the refund example raise the limit of a day from 5,000 to 50,000 euros and change a description. Compare the versions.',
    expected: 'The limit is the first change and "riskier", with both values and the workflow that uses it. The description is neutral.',
    async run() {
      const files = fixture('refund')
      const { id } = await project(files)
      const action = files.find(f => f.path === 'ontology/actions/book-refund.yaml')!
      const invoice = files.find(f => f.path === 'ontology/objects/invoice.yaml')!
      await save(await owner(), id, 1, [
        { ...action, content: action.content.replace('max: "5000.00", per: day', 'max: "50000.00", per: day') },
        { ...invoice, content: invoice.content.replace('What a customer has to pay, or has paid.', 'What a customer pays.') },
      ])
      const result = await (await owner()).take(await at(id, '/compare?from=1&to=2'))
      const [first] = result.changes
      must(first.risk === 'riskier' && JSON.stringify(first).includes('50000.00') && JSON.stringify(first).includes('"5000.00"'), short(first))
      return `${result.changes.length} changes, first ${first.risk}: ${(first.path ?? []).join('.')}`
    },
  },
  {
    id: 'CMP-002', area: 'compare', kind: 'Boundary', priority: 'P2', title: 'A version compared with itself, backwards, and with nothing',
    steps: 'Compare 1 with 1, 2 with 1, nothing with 1, and 1 with a version that is not there.',
    expected: 'No changes; the change the other way round; everything as new; 404.',
    async run() {
      const { id } = await project([HEAD(), skill('a')])
      const who = await owner()
      await save(who, id, 1, [skill('b')])
      const same1 = await who.take(await at(id, '/compare?from=1&to=1'))
      const back = await who.take(await at(id, '/compare?from=2&to=1'))
      const all = await who.take(await at(id, '/compare?to=1'))
      must(same1.changes.length === 0 && back.changes[0].kind === 'removed' && all.changes.every((c: any) => c.kind === 'added'), `${short(same1)} ${short(back.changes)}`)
      return `0, ${back.changes.length} removed, ${all.changes.length} added, ${refusal(await who.ask(await at(id, '/compare?from=1&to=9')), 404, 'version 9')}`
    },
  },
  {
    id: 'CMP-003', area: 'compare', kind: 'Negative', priority: 'P1', title: 'Comparing versions in which a file says nothing sensible',
    steps: 'Save an agent that is a list and a rule with fields that the format does not know. Compare with the version before.',
    expected: '200. The page can show the change and says which file it could not read.',
    async run() {
      const files = fixture('refund')
      const { id } = await project(files)
      await save(await owner(), id, 1, [{ path: 'agents/letter-reader.yaml', content: '- 1\n- 2\n' }, { path: 'ontology/rules/refund-allowed.yaml', content: 'id: refund-allowed\ntabel: 5\n' }])
      const result = await (await owner()).take(await at(id, '/compare?from=1&to=2'))
      must(result.changes.length > 0 || result.unreadable?.length > 0, short(result))
      return `${result.changes.length} changes, not readable: ${short(result.unreadable, 200)}`
    },
  },
  {
    id: 'PRJ-007', area: 'projects', kind: 'Boundary', priority: 'P3', title: 'Half of an emoji in a title and in a file',
    steps: 'Send a title that ends in the first half of an emoji, as a program does that cuts a text to a length, and a title and a file with the half between two letters.',
    expected: 'All are saved. The half at the end is gone, and the one between letters is the sign for an unknown character, as the API promises for every text. Never 500.',
    async run() {
      const cut = await kept(await create({ title: 'cut \uD83D', files: [skill('cut', 'cut')] }))
      must(cut.status === 201 && cut.body.title === 'cut', `${cut.status} ${short(cut.text)}`)
      const made = await kept(await create({ title: 'c\uD83Dut', files: [skill('cut', 'c\uD83Dut')] }))
      must(made.status === 201 && made.body.title === 'c\uFFFDut', `${made.status} ${short(made.text)}`)
      must((await file(made.body.id, 1, 'skills/cut/SKILL.md')).content.includes('c\uFFFDut'), 'the file')
      return '201 twice, gone at the end, U+FFFD between letters'
    },
  },
  {
    id: 'PRJ-006', area: 'projects', kind: 'Function', priority: 'P1', title: 'A viewer reads everything and changes nothing',
    steps: 'As Viewer, read the project, its files, versions and comparison, and try to save, rename, delete and restore.',
    expected: '200 for each read and 403 for each change.',
    async run() {
      const { id } = await project(fixture('refund'))
      const v = await viewer()
      for (const rest of ['', '/versions', '/sittings', '/versions/1', '/versions/1/files', '/versions/1/package', '/compare?to=1', '/map', '/tests', '/release', '/releases', '/git', '/tries']) {
        const { status } = await v.ask(await at(id, rest))
        must(status === 200, `${rest} ${status}`)
      }
      const said = [await save(v, id, 1, [skill('x')]), await v.ask(await at(id), { method: 'PATCH', body: { title: 'x' } }), await v.ask(await at(id), { method: 'DELETE' }), await v.ask(await at(id, '/versions/1/restore'), { method: 'POST', body: { base: 1 } })]
      must(said.every(a => a.status === 403 && codeOf(a) === 'forbidden'), said.map(a => a.status).join(' '))
      return '13 reads 200, 4 changes 403'
    },
  },
]

export default [...titles, ...versions, ...paths, ...contents]
