/** Knowledge bases: documents that people keep on a page and agents search in (docs/agents/knowledge-bases.md). */
import { at, employee, lead, parts, until } from '../parts.ts'
import type { Visitor } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, needs = parts('knowledge')): Scenario => ({ id, area: 'bases', kind, priority, title, steps, expected, run, needs })

let count = 0
/** One of its own for each scenario, which only employees may search and only administrators may change. */
async function base(more: Record<string, unknown> = {}): Promise<{ id: string; rest: (more?: string) => string }> {
  const id = `scenario-${Date.now().toString(36)}-${++count}`
  await (await lead()).take(at('/knowledge-bases'), { method: 'POST', body: { id, title: `Rules of a scenario ${count}`, about: 'Rules for returns', owner: 'administrator', searchers: ['employee'], needsApproval: false, ...more } })
  return { id, rest: (path = '') => at(`/knowledge-bases/${id}${path}`) }
}
type Base = Awaited<ReturnType<typeof base>>
const put = async (who: Visitor, { rest }: Base, name: string, text: string, more: Record<string, string> = {}) =>
  who.ask(rest(`/documents?${new URLSearchParams({ name, file: `${name}.md`, wait: '15', ...more })}`), { method: 'PUT', raw: new TextEncoder().encode(text), headers: { 'content-type': 'application/octet-stream' } })
interface Found { parts: Array<{ document: { name: string; title: string }; place: string; text: string }>; version: number }
const search = (who: Visitor, { rest }: Base, question: string) => who.take<Found>(rest('/search'), { method: 'POST', body: { question, by: 'words' } })
const names = ({ parts }: Found) => [...new Set(parts.map(({ document }) => document.name))].sort()
const FRAGILE = '# Lamps\n\n## Broken on arrival\n\nA lamp that arrives broken is refunded in full, without sending it back.\n\n## Changed mind\n\nWhoever changes their mind sends the lamp back within 30 days.'

const scenarios: Scenario[] = [
  row('KNB-001', 'Function', 'P0', 'A document is brought, found with its place, replaced and found anew', 'Make a knowledge base, bring a document in Markdown, search for a sentence of it, bring the document again with another number of days, and search again.', 'The part that is found names the document and its heading. After the second version only the new number is found, and the old version is still in the list of versions.', async () => {
    const by = await lead(), mine = await base()
    same((await put(by, mine, 'lamps', FRAGILE)).status, 200, 'bringing it')
    const [first] = (await search(await employee(), mine, 'lamp arrives broken')).parts
    must(first?.document.name === 'lamps' && first.place.includes('Broken on arrival') && first.text.includes('refunded in full'), `found: ${short(first)}`)
    same((await put(by, mine, 'lamps', FRAGILE.replace('30 days', '45 days'))).status, 200, 'bringing it again')
    const again = await search(await employee(), mine, 'changes their mind days')
    must(again.parts.some(({ text }) => text.includes('45 days')) && !again.parts.some(({ text }) => text.includes('30 days')), `after the change: ${short(again.parts)}`)
    const { versions } = await by.take<{ versions: unknown[] }>(mine.rest('/versions'))
    must(versions.length === 2, `${versions.length} versions`)
    return `${first.place}: "${short(first.text, 90)}", then 45 days in version ${again.version}`
  }),
  row('KNB-002', 'Isolation', 'P0', 'A document that only one role may read', 'Bring two documents, one of them for the lead of finance alone. Somebody who is only an employee searches for words of both, asks for the document by its name, and tries to bring one.', 'They find one, and hear nothing of the other. The lead finds both. Bringing is refused.', async () => {
    const by = await lead(), other = await employee(), mine = await base({ searchers: ['employee', 'finance-lead'] })
    await put(by, mine, 'lamps', FRAGILE)
    const secret = `# Salaries\n\nThe Zimtstern rule for a lamp that arrives broken in the office of the lead.`
    const said = await put(by, mine, 'salaries', secret, { readers: 'role:finance-lead' })
    must(said.status === 200, `the one for the lead: ${said.status} ${short(said.text)}`)
    same(names(await search(by, mine, 'lamp arrives broken')), ['lamps', 'salaries'], 'the lead finds')
    const found = await other.ask(mine.rest('/search'), { method: 'POST', body: { question: 'lamp arrives broken Zimtstern', by: 'words' } })
    must(found.status === 200 && !/Zimtstern rule|salaries/i.test(found.text), `the employee sees it: ${short(found.text)}`)
    same(names(found.body), ['lamps'], 'the employee finds')
    const [open, bring] = [await other.ask(mine.rest('/document?name=salaries')), await put(other, mine, 'lamps', '# Mine')]
    must(open.status >= 400 && open.status < 500 && bring.status >= 400 && bring.status < 500, `opening ${open.status}, bringing ${bring.status}`)
    return `one of two found; opening it by name ${open.status}, bringing one ${bring.status}`
  }),
  row('KNB-003', 'Data integrity', 'P0', 'A document that must not be kept any more', 'Bring a document with the name of a customer, delete it, and look for it in the search, in every version and as a file.', 'It is in no version any more, neither its words nor its file. The other document is still found.', async () => {
    const by = await lead(), mine = await base(), word = `Zimtstern${Date.now().toString(36)}`
    await put(by, mine, 'lamps', FRAGILE)
    await put(by, mine, 'letter', `# A letter\n\n${word} wrote that the lamp arrived broken.`)
    same(names(await search(by, mine, word)), ['letter'], 'before')
    const gone = await by.ask(mine.rest('/document?name=letter'), { method: 'DELETE' })
    must(gone.status < 300, `deleting: ${gone.status} ${short(gone.text)}`)
    await until('the document to be gone', async () => names(await search(by, mine, word)).length === 0, 30)
    const { versions } = await by.take<{ versions: Array<{ version?: number; number?: number }> }>(mine.rest('/versions'))
    for (const one of versions) {
      const old = await by.ask(mine.rest('/search'), { method: 'POST', body: { question: word, by: 'words', version: one.version ?? one.number } })
      must(old.status !== 200 || old.body.parts.length === 0, `version ${one.version ?? one.number} still has it: ${short(old.text)}`)
    }
    const file = await by.ask(mine.rest('/document/file?name=letter'))
    same(file.status, 404, 'its file')
    same(names(await search(by, mine, 'lamp arrives broken')), ['lamps'], 'the other one')
    return `in none of ${versions.length} versions, and its file is ${file.status}`
  }),
  row('KNB-004', 'Negative', 'P1', 'What is not in the documents is not found', 'Search for something that no document says, in an empty base and in one with documents. Ask for a base that is not there, and for one of another area.', 'Nothing is found, and the answer says so. A base that is not there is 404.', async () => {
    const by = await employee(), empty = await base(), mine = await base()
    await put(await lead(), mine, 'lamps', FRAGILE)
    same((await search(by, empty, 'lamp')).parts.length, 0, 'in an empty one')
    same((await search(by, mine, 'Quetzalcoatlus')).parts.length, 0, 'of words that nobody wrote')
    const [none, abroad] = [await by.ask(at('/knowledge-bases/not-there/search'), { method: 'POST', body: { question: 'lamp' } }), await by.ask(`/api/v1/areas/support/knowledge-bases/${mine.id}/search`, { method: 'POST', body: { question: 'lamp' } })]
    same([none.status, abroad.status], [404, 404], 'a base that is not there, and one of another area')
    return 'nothing found twice, 404 twice'
  }),
]
export default scenarios
