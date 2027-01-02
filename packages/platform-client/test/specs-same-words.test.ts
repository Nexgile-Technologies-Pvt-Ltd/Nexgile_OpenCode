/**
 * #2523: who changes words or a list that somebody else may change at the same moment says what they saw, so that the words of a colleague
 * are not gone in silence. This reads every route of Specs that changes something: one that takes words or a list has a sign of what the
 * person saw in its body (`version`, `was`, …), or stands here with the reason why it needs none.
 */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { ROUTES } from '../src/index.ts'

/** What a body says of what the person saw. */
const SIGNS = new Set(['version', 'revision', 'was', 'expected', 'updatedAt', 'expectedUpdatedAt', 'previous', 'seen', 'seenAt', 'savedAt', 'digest'])

/** Without such a sign, each with its reason. */
const WITHOUT: Record<string, string> = {
  // a sign with another name, or a refusal of its own
  'specs.projectDocs.update': '`from`: the title and the name as the page showed them',
  'specs.caseStates.put': '`from`: when what the person saw was said',
  'specs.contractScope.mark': '`onlyIf`: only what is still marked so',
  'specs.lostPrograms.updateNote': '`seenDoneAt`',
  'specs.featureRules.confirm': '`text` is the rule as the person saw it: with other words it is refused',
  'specs.ruleChecks.answer': '`text` is the rule as the person saw it, and only who is asked answers',
  'specs.workItems.bulk': 'each item has its `version`',
  'specs.workItems.tick': '`line` is the line as the person saw it: one that says something else is refused',
  'specs.automations.changeNotes': 'each change of a note has its `was`',
  'specs.transition.set': '`was` in `features` and in `records`',
  'specs.topics.exclude': '409 `stale_revision` when somebody has given another reason',
  'specs.expertQuestions.decide': '409 once somebody has decided',
  // one's own
  'specs.agentChats.update': "the person's own chat",
  'specs.agentChats.correctSummary': "the person's own chat",
  'specs.comments.edit': "the person's own comment",
  'specs.impact.mark': "the person's own mark beside those of the others",
  'specs.questionSets.answer': 'only who is asked answers',
  'specs.expertQuestions.answer': 'only who is asked answers',
  // no words: a choice about the things that it names, each for itself, and the page shows who chose
  'specs.projects.areaStep': 'a choice about one area',
  'specs.codeRules.set': 'a choice for one folder',
  'specs.comparisons.answer': 'a choice about two features',
  'specs.places.set': 'a choice for each feature in each place',
  'specs.unusedCode.keep': 'a switch for one place in the code',
  'specs.testCaseRules.link': 'one of the limits that stand in the rule',
  'specs.ruleSamples.decideFile': 'a choice for each row of a file, before it is taken over with `seen`',
  'specs.trackerSync.update': 'a choice for each name of the other system: only those that the person changed are sent',
  'specs.projects.updateSettings': 'switches, each for itself',
  'specs.meetings.update': 'where one point goes, and whether it is ticked',
  'specs.sources.validity.set': 'two days',
  'specs.knowledge.validity.set': 'two days',
  'specs.knowledge.owner.set': 'one person, or one team',
  'specs.knowledgeConnections.owner.set': 'one column',
  'specs.knowledge.sources.update': 'a number or a choice; no form of ours changes the name, only a program does, which says itself what is right',
  // nothing is there that could be lost
  'specs.knowledge.tree.write': 'a folder that has a page keeps it',
  'specs.knowledgeShared.projects.change': 'says which project comes and which goes, never the whole list',
  'specs.feedbackMail.make': 'a new address in place of the one it names',
  'specs.knowledgeMail.make': 'a new address in place of the one it names',
  // nobody can see the secret that was there
  'specs.publishTargets.setCredential': 'a secret',
  'specs.outsideActionAccounts.set': 'a secret',
  'specs.knowledgeConnections.setCredential': 'a secret',
  'specs.testAccounts.setSecret': 'a secret',
}

interface Field {
  type?: string | string[]
  format?: string
  pattern?: string
  enum?: unknown[]
  const?: unknown
  maxLength?: number
  properties?: Record<string, Field>
  anyOf?: Field[]
  oneOf?: Field[]
  allOf?: Field[]
  $ref?: string
}
type Body = Field & { $defs?: Record<string, Field> }

function fieldsOf(schema: z.ZodType): Map<string, Field[]> {
  const body = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Body
  const fields = new Map<string, Field[]>()
  const walk = (one: Field) => {
    if (one.$ref) return walk(body.$defs![one.$ref.split('/').at(-1)!]!)
    for (const [name, field] of Object.entries(one.properties ?? {})) fields.set(name, [...(fields.get(name) ?? []), field])
    for (const more of [one.anyOf, one.oneOf, one.allOf]) more?.forEach(walk)
  }
  walk(body)
  return fields
}
/** Free words, a list, or something made of them; not a switch, a number, a day, an id or one of some choices. */
function isWordsOrList(field: Field): boolean {
  const parts = [field.anyOf, field.oneOf, field.allOf].flatMap((list) => list ?? [])
  if (parts.length > 0) return parts.some(isWordsOrList)
  if (field.type === 'array' || field.type === 'object' || field.$ref) return true
  return field.type === 'string' && !field.enum && field.const === undefined && !field.format
}

const CHANGES = Object.values(ROUTES).filter((r) => r.id.startsWith('specs.') && ['PATCH', 'PUT'].includes(r.method) && 'body' in r && r.body)
const without = CHANGES.flatMap((r) => {
  const fields = fieldsOf((r as unknown as { body: z.ZodType }).body)
  if ([...fields.keys()].some((name) => SIGNS.has(name))) return []
  const words = [...fields].filter(([name, all]) => name !== 'timeZone' && all.some(isWordsOrList)).map(([name]) => name)
  return words.length > 0 ? [{ id: r.id as string, words }] : []
})

describe('two people change the same words at the same moment', () => {
  test('a route that takes words or a list says what the person saw, or why it need not', () => {
    expect(without.filter((r) => !WITHOUT[r.id]).map((r) => `${r.id} (${r.words.join(', ')})`)).toEqual([])
  })
  test('the list of reasons is of today', () => {
    expect(Object.keys(WITHOUT).filter((id) => !without.some((r) => r.id === id))).toEqual([])
  })
})
