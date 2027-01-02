/** #2550: what a page says in the place of "An Editor can …" once the project can only be read, and that no such sentence goes around it. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import messages from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { en, render, textOf } from '../../__tests__/fixtures'
import { OnlyRead, useOnlyReadWords, useWhoCan, WHO_CAN, WHO_CAN_BEGIN } from '../only-read'

const TEXTS: Readonly<Record<string, string>> = messages
const SPECS = join(import.meta.dir, '../..')
const LISTS = 'components/only-read.ts'
const sources = readdirSync(SPECS, { recursive: true, withFileTypes: true })
  .filter((one) => one.isFile() && /\.tsx?$/.test(one.name) && !one.parentPath.includes('__tests__'))
  .map((one) => join(one.parentPath, one.name))
  .map((path) => ({ file: relative(SPECS, path).replaceAll('\\', '/'), code: readFileSync(path, 'utf8') }))
const listed = [...WHO_CAN, ...WHO_CAN_BEGIN]

function Say({ of, values }: { of: string; values?: Record<string, unknown> }) {
  return <p>{useWhoCan()(of, values)}</p>
}
function Instead() {
  return <p>{useOnlyReadWords() ?? 'somebody can'}</p>
}
const said = (of: string, isOnlyRead: boolean, values?: Record<string, unknown>) => textOf(render(<OnlyRead.Provider value={isOnlyRead}><Say of={of} values={values} /></OnlyRead.Provider>))

/** The function whose argument the text at `at` is, through brackets that only group: `t` of `t(a ? 'x' : (b ? 'y' : 'z'))`. */
function calledWith(code: string, at: number): string | null {
  let open = 0
  for (let i = at - 1; i >= 0 && at - i < 2_000; i--) {
    const char = code[i]
    if (char === ')' || char === ']' || char === '}') open++
    else if (char === '(' || char === '[' || char === '{') {
      if (open > 0) { open--; continue }
      if (char !== '(') return null
      const name = /([\w$]+)$/.exec(code.slice(Math.max(0, i - 40), i))?.[1]
      if (name) return name
    }
  }
  return null
}

describe('useWhoCan', () => {
  test('says who can do it while somebody can, and in a project that can only be read that nobody can', () => {
    for (const key of WHO_CAN) {
      expect(said(key, false, { people: 'Olivia' })).not.toBe(en('specs.closing.note.onlyRead'))
      expect(said(key, true, { people: 'Olivia' })).toBe(en('specs.closing.note.onlyRead'))
    }
  })

  test('where the sentence also says that there is nothing yet, that stays', () => {
    for (const key of WHO_CAN_BEGIN) {
      expect(said(key, false)).not.toBe(en('specs.closing.note.nothingHere'))
      expect(said(key, true)).toBe(en('specs.closing.note.nothingHere'))
    }
    expect(en('specs.closing.note.nothingHere')).toStartWith('There is nothing here')
  })

  test('any other text is said as it is, in both', () => {
    for (const isOnlyRead of [false, true]) expect(said('specs.goals.intro', isOnlyRead)).toBe(en('specs.goals.intro'))
  })

  test('the words alone are there only in such a project', () => {
    expect(textOf(render(<Instead />))).toBe('somebody can')
    expect(textOf(render(<OnlyRead.Provider value><Instead /></OnlyRead.Provider>))).toBe(en('specs.closing.note.onlyRead'))
  })
})

/** Sentences that name who can do something and stay as they are in a project that can only be read, by the reason. */
const STAYS: Readonly<Record<string, readonly string[]>> = {
  'the answer to a press, which names what was refused; its button is not there in such a project': [
    'specs.agent.chat.changes.outcome.cannotAccept', 'specs.agent.chat.changes.outcome.cannotReject', 'specs.agent.chat.errors.applyForbidden', 'specs.agent.chat.share.errors.forbidden',
    'specs.automations.call.errors.forbidden', 'specs.contents.refused.readOnly', 'specs.demands.errors.fileShared', 'specs.features.tree.refused.forbidden', 'specs.project.errors.forbidden',
    'specs.recovery.errors.budgetSpent', 'specs.recovery.errors.noBudget', 'specs.releases.errors.frozenLimit',
  ],
  'stands in a dialog or a form that does not open there': [
    'specs.contracts.delete.description', 'specs.doNotTouch.mark.introAsks', 'specs.features.delete.effect', 'specs.itemActions.delete.documentEffect', 'specs.itemActions.delete.specEffect',
    'specs.newChange.code.noneAsk', 'specs.newChange.notAllowed.project', 'specs.parity.decide.secondHint', 'specs.skills.delete.question', 'specs.urgentFixes.edit.dateFixed', 'specs.views.shareNotAllowed',
  ],
  'said only to somebody who may do it': [
    'specs.automations.lines.adminsOnly', 'specs.automations.lines.adminsOnlyNobody', 'specs.oldSystem.next.amountFirst', 'specs.recovery.check.now.needsBudget', 'specs.recovery.now.needsBudget',
  ],
  'its place asks for the words by itself, or is not shown there': [
    'specs.automations.lines.askNobody', 'specs.editor.readOnly.role', 'specs.editor.readOnly.roleSuggests', 'specs.feedback.connect.whoCan', 'specs.help.empty.skills.who', 'specs.help.empty.who',
    'specs.impact.starts.how.nameByEditor', 'specs.ruleChecks.card.mayNot', 'specs.suggestions.dock.whoDecides',
  ],
  'true there too: it says what the role sees, or speaks of several projects or of the whole organisation': [
    'specs.compareSystems.look.reader', 'specs.compareSystems.one.compareReader', 'specs.designMap.features.testsNotForYou', 'specs.project.closedToRole.editors', 'specs.project.closedToRole.managers',
  ],
  'says first what happened, which has to stay': [
    'specs.codeRead.failed.accessAsk', 'specs.codeRead.failed.goneAsk', 'specs.codeRead.failed.otherAsk', 'specs.codeRead.failed.sizeAsk', 'specs.codeRead.failed.spaceAsk', 'specs.contracts.deletedByOther',
    'specs.openPoints.fix.suggested', 'specs.personalData.file.heldReader',
  ],
}

/** "An Editor of the project can …", "Somebody who edits the project starts …", "Your role lets you only …". */
const NAMES_WHO = [
  /\b(?:owners?|admins?|editors?)\b[^.]{0,40}\bof (?:the|this) project\b[^.]{0,20}\b(?:can|may|has to|decides?|switch|change|set|accept|says?)\b/i,
  /\b(?:somebody|someone|whoever|people) (?:who )?(?:(?:may|can) )?(?:edits?|manages?|changes?)\b[^.]{0,50}\b(?:can|decides?|starts?|says?|adds?|accepts?)\b/i,
  /\byour role\b[^.]{0,20}\b(?:lets|does not|doesn't|cannot|allows)\b/i,
]

describe('the sentences of Specs that name who can do something', () => {
  test('those of the lists are texts, and each is said somewhere', () => {
    const all = sources.filter((one) => one.file !== LISTS).map((one) => one.code).join('\n')
    expect(listed.filter((key) => TEXTS[key] === undefined)).toEqual([])
    expect(listed.filter((key) => !all.includes(`'${key}'`))).toEqual([])
    expect([...WHO_CAN].filter((key) => WHO_CAN_BEGIN.has(key))).toEqual([])
  })

  test('each of them goes through useWhoCan, not through t', () => {
    const around: string[] = []
    for (const { file, code } of sources) {
      if (file === LISTS) continue
      for (const key of listed) {
        for (let at = code.indexOf(`'${key}'`); at >= 0; at = code.indexOf(`'${key}'`, at + 1)) if (calledWith(code, at) === 't') around.push(`${file}: ${key}`)
      }
    }
    expect(around).toEqual([])
  })

  test('a new one is in WHO_CAN or WHO_CAN_BEGIN of only-read.ts, or stands here with the reason why it stays as it is', () => {
    const code = sources.filter((one) => one.file !== LISTS).map((one) => one.code).join('\n')
    const known = new Set([...listed, ...Object.values(STAYS).flat()])
    const used = new Set([...code.matchAll(/'(specs\.[\w.]+)'/g)].map(([, key]) => key!))
    expect([...used].filter((key) => !known.has(key) && NAMES_WHO.some((one) => one.test(TEXTS[key] ?? ''))).sort()).toEqual([])
  })

  test('nothing stands here for a text that is gone', () => {
    expect(Object.values(STAYS).flat().filter((key) => TEXTS[key] === undefined)).toEqual([])
  })
})
