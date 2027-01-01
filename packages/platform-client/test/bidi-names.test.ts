/**
 * SEC-013: names refuse the bidirectional embedding, override and isolate controls, which make a name read differently
 * than it is (`invoice_\u202Egnp.exe` shows as "invoice_exe.png"), in a list and in a confirmation alike. Right-to-left
 * text itself, emoji joiners and zero-width non-joiners stay allowed.
 */
import { describe, expect, test } from 'bun:test'
import {
  BIDI_CONTROLS_MESSAGE,
  checkFeedbackFields,
  checkSentFeedback,
  checkTestBugFields,
  checkTestCaseFields,
  checkTestRunFields,
  checkThemeFields,
  CreateOrgBody,
  CreateSpecBody,
  CreateSpecProjectBody,
  DisplayName,
  KnowledgeFolderName,
  KnowledgeName,
  knowledgeNameProblem,
  CompanyModelName,
  noBidiControls,
  noUnseenSigns,
  ROUTES,
  WorkItemTitle,
} from '../src/index.ts'

const CONTROLS = ['\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069']
const messages = (r: { success: boolean; error?: { issues: Array<{ message: string }> } }) => (r.success ? [] : r.error!.issues.map((i) => i.message))

describe('bidirectional controls in names (SEC-013)', () => {
  test('each control is refused in every name, with one message', () => {
    for (const c of CONTROLS) {
      expect(noBidiControls(`a${c}b`)).toBe(false)
      expect(knowledgeNameProblem(`invoice_${c}gnp.exe`)).toBe(BIDI_CONTROLS_MESSAGE)
      expect(messages(KnowledgeName.safeParse(`notes_${c}dm.exe`))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(KnowledgeFolderName.safeParse(`Folder${c}`))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(DisplayName.safeParse(`Adam${c} Admin`))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(CreateOrgBody.safeParse({ name: `Acme${c}`, slug: 'acme-x' }))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(CreateSpecProjectBody.safeParse({ name: `Pay${c}stnemy`, key: 'PAY', visibility: 'private' }))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(CreateSpecBody.safeParse({ name: `Login${c}tixe`, type: 'feature' }))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(WorkItemTitle.safeParse(`Fix${c}eteled`))).toEqual([BIDI_CONTROLS_MESSAGE])
    }
  })

  test('right-to-left words, the marks around them, emoji joiners and zero-width non-joiners are fine', () => {
    for (const name of ['تقرير المبيعات', 'דוח מכירות.pdf', 'Report \u200Fעברית\u200E 2026', '👩‍💻 team', 'می‌خواهم', 'Plain name']) {
      expect([name, knowledgeNameProblem(name)]).toEqual([name, null])
      expect([name, DisplayName.safeParse(name).success]).toEqual([name, true])
      expect([name, WorkItemTitle.safeParse(name).success]).toEqual([name, true])
      expect([name, CreateSpecProjectBody.safeParse({ name, key: 'RTL', visibility: 'private' }).success]).toEqual([name, true])
    }
  })

  test('no route takes such a character in a name, a title or a file name', () => {
    const NAMED = /(^|[.\]])(name|title|label|displayName|folderName|fileName|named|saveAs)$/
    /** Fields that take one, and why each may. A new field belongs here only when nobody can give something a name with it. */
    const MAY: ReadonlyArray<[RegExp, string]> = [
      [/^specs\.approvals\.updatePolicy |^specs\.approvalTemplates\.(create|update) policy\./, 'a policy is sent whole: the server refuses a new or a changed one (approvals.integration.ts, approval-templates.integration.ts)'],
      [/^specs\.workItemStatuses\.replace /, 'the statuses are sent whole: the server refuses a new or a changed one (statuses.integration.ts)'],
      [/^specs\.trackers\.saveMapping |^specs\.trackerSync\.update |^specs\.trackerSending\.start sync\./, 'the words of the other system, as it writes them'],
      [/^specs\.views\.\w+ query\.label$|^specs\.urgentFixes\.settings label$/, 'a label of the Git host or of the items, to find them by'],
      [/^specs\.knowledge\.speakers\.name names\[\]\.label$/, 'the speaker as the transcript says it'],
      [/^sso\.providers\.(create|update) attributeMap\.name$/, 'the name of a claim'],
      [/^specs\.impact\.look |^specs\.unusedCode\.keep /, 'a name that is looked up in the code'],
      [/^specs\.(scope\.set|goals\.decide|caseStates\.put) /, 'the title of a requirement that is there already, to find it again'],
      [/^specs\.demandLists\.fillWorkbook |^specs\.rehearsals\.create checks/, 'a sheet of the file, or a check of the document, that is looked up'],
      [/ expected\./, 'the settings as the person had them: compared with the stored ones, never stored (specs/__tests__/settings-together.integration.ts)'],
      [/^specs\.phases\.update was\./, 'the phase as the person had it: compared with the stored one, never stored (work-items/__tests__/views.integration.ts)'],
      [/^studio\.(groups\.update|projects\.update|runtimes\.rename|tests\.updateSet) was\./, 'what the person saw there: compared with the stored name, never stored (studio/meanwhile.ts)'],
      [/^specs\.projectDocs\.update from\./, 'the title and the name as the page showed them: compared with the stored ones, never stored'],
      [/^studio\.map\.(drafts|checks|compare) /, 'what a program found: a draft that no entry can hold is not taken, and a comparison stores nothing'],
      [/^companyMap\.(drafts|compare) /, 'what a program found: one with such a sign anywhere is left out and counted, so that the others come in (company-map/__tests__/drafts.integration.ts)'],
      [/^companyMapModels\.(compare|take) entries/, 'what a model of another program calls its numbers: one with such a sign is left out and counted, as above (company-map/models/__tests__/models.integration.ts)'],
      [/^companyMapModels\.tables /, 'a table as a model writes its name, to find it in the sources: nothing is stored'],
      [/^studio\.tables\.ask /, 'a table of a database, as the database writes its name, to find it there'],
      [/^chatMoves\.ask folders\[\]\./, "a folder of the person's computer and its Git hosts, as they are named there: the workspace looks for their commits, nothing is stored"],
      [/^pullRequestReview\.repair about\.name$/, 'the name of a check, as the Git host writes it, to find it there'],
      [/^(runner\.)?fileTransfers\.create /, "a file's own name: the runner writes it without them (files-upload.test.ts)"],
      [/^runner\.previews\.create title$/, "a chat's title: the server takes them out (previews-sharing.integration.ts)"],
      [/^runner\.sharedChats\.tell /, "the copy of a chat, whose texts are the chat's own: the runner takes them out of the names (shared-chats/entries.test.ts), and the server out of the title (shared-chats.integration.ts)"],
      [/^specs\.agentChats\.update /, 'the server takes them out (agent-chat/history.integration.ts)'],
      [/^specs\.feedback\.(submit|publicSubmit|send) /, "a customer's words: the server takes them out (the test below, feedback.integration.ts, send.integration.ts)"],
      [/^specs\.themes\.(create|update) |^specs\.test(Cases|Runs|Bugs|Executions)\.(create|update) /, 'a check after the schema says which rule is broken (the test below)'],
    ]
    const takes = (schema: Schema, value: string): boolean => schema.safeParse(value).success
    const loose = [...new Set(Object.values(ROUTES).flatMap((route) => ('body' in route && route.body ? fieldsOf(route.body as unknown as Schema) : [])
      .filter(([path, schema]) => NAMED.test(path) && takes(schema, 'Night load') && takes(schema, 'Night \u202Eload'))
      .map(([path]) => `${route.id} ${path}`)))]
    expect(loose.filter((field) => !MAY.some(([which]) => which.test(field)))).toEqual([])
    expect(MAY.filter(([which]) => !loose.some((field) => which.test(field))).map(([which]) => String(which))).toEqual([])
  })

  test('a name is one line: a line break or an escape sign is refused', () => {
    const NAMES: Array<[keyof typeof ROUTES, (name: string) => object]> = [
      ['specs.drawings.update', (title) => ({ title })],
      ['specs.forks.set', (name) => ({ baseId: '01a2c237-84a5-70df-9e88-33e2a8241bdc', forks: [{ repositoryId: '01a2c237-84a5-70df-9e88-33e2a8241bdd', name }] })],
      ['specs.versions.create', (name) => ({ name })],
      ['specs.versions.rename', (name) => ({ name })],
      ['specs.knowledgeLabels.update', (name) => ({ name })],
      ['specs.findings.makeWorkItem', (title) => ({ title })],
    ]
    for (const [id, body] of NAMES) {
      const schema = (ROUTES[id] as unknown as { body: Schema }).body
      expect([id, schema.safeParse(body('Night load')).success]).toEqual([id, true])
      for (const c of ['\n', '\t', '\u0000', '\u001b', '\u0085']) expect([id, messages(schema.safeParse(body(`Night${c}load`)) as never)]).toEqual([id, ['must be one line, without control characters']])
    }
  })

  test('the checks that come after the schema: test cases, runs, bugs and themes refuse it, words of a customer do not', () => {
    const refused = [{ field: 'body.title', rule: 'control_characters' }]
    for (const c of CONTROLS) {
      const name = `Invoice ${c}gnp.exe`
      expect(checkTestCaseFields({ title: name })).toEqual(refused as never)
      expect(checkTestBugFields({ title: name })).toEqual(refused as never)
      expect(checkTestRunFields({ name })).toEqual([{ field: 'body.name', rule: 'control_characters' }])
      expect(checkThemeFields({ title: name })).toEqual(refused as never)
      expect(checkFeedbackFields({ title: `Call me on ${c}+49 30 1`, body: 'It stopped', name: `Ada${c}` })).toEqual([])
      expect(checkSentFeedback({ text: `Call me on ${c}+49 30 1`, name: `Ada${c}`, agreed: true })).toEqual([])
      expect(checkSentFeedback({ text: ` ${c}\n${c}` })).toEqual([{ field: 'body.text', rule: 'required' }])
      expect(checkFeedbackFields({ title: c, body: 'It stopped' })).toEqual([{ field: 'body.title', rule: 'required' }])
    }
    // text on several lines keeps them: a paragraph that mixes two directions may need one
    expect(checkTestCaseFields({ description: 'a\u202Eb', steps: [{ action: 'a\u2067b', expected: 'c' }] })).toEqual([])
    expect(checkTestCaseFields({ title: '\u05D3\u05D5\u05D7 \u200F2026' })).toEqual([])
  })
})

interface Schema {
  safeParse(value: unknown): { success: boolean }
  _zod: { def: Record<string, unknown> & { type: string } }
}

/** Every text field of a schema, with its path. */
function fieldsOf(schema: Schema, path = '', seen = new Set<Schema>()): Array<[string, Schema]> {
  if (seen.has(schema)) return []
  seen.add(schema)
  const { def } = schema._zod
  const into = (inner: unknown, at = path): Array<[string, Schema]> => fieldsOf(inner as Schema, at, new Set(seen))
  switch (def.type) {
    case 'object':
      return Object.entries(def.shape as Record<string, unknown>).flatMap(([key, value]) => into(value, path ? `${path}.${key}` : key))
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'readonly':
    case 'catch':
    case 'nonoptional':
      return into(def.innerType)
    case 'array':
      return into(def.element, `${path}[]`)
    case 'record':
      return into(def.valueType, `${path}{}`)
    case 'union':
      return (def.options as unknown[]).flatMap((option) => into(option))
    case 'pipe':
      return schema.safeParse('Night load').success ? [[path, schema]] : [...into(def.in), ...into(def.out)]
    case 'string':
      return [[path, schema]]
    default:
      return []
  }
}

test('a name of the company map has the joiners that its people write, and no other sign that nobody sees', () => {
  const ALI_REZA = '\u0639\u0644\u06cc\u200c\u0631\u0636\u0627'
  for (const name of ['Shop', 'Größe', ALI_REZA, '\u0915\u094d\u200d\u0937', '👩‍💻 Team', '👩🏽‍💻', '❤️‍🔥']) {
    expect([name, noUnseenSigns(name)]).toEqual([name, true])
    expect(CompanyModelName.safeParse(name).success).toBe(true)
  }
  for (const sign of ['\u00ad', '\u200b', '\u200c', '\u200d', '\u200e', '\u202e', '\u2060', '\u2066', '\ufeff'])
    for (const name of [`Sh${sign}op`, `${ALI_REZA}${sign}a`, `${sign}${ALI_REZA}`]) {
      expect([name, noUnseenSigns(name)]).toEqual([name, false])
      expect(CompanyModelName.safeParse(name).success).toBe(name.trim() !== name)
    }
})
