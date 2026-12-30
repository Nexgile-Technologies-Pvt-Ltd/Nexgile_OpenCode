/** Emails in the words of the package, and people outside the company who answer: what may stand there, and what they may not decide alone (docs/agents/outside-answers.md). */
import { languagesOf, mailKindOf, type MailKind, type WordsOf } from '../mails/index.ts'
import type { Place, PlaceCheck } from '../places/index.ts'
import { checkData, filePath, MAIL_LANGUAGES, needsApproval, partOfPath, type AskMail, type Outside, type ProblemPath } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

const IS: Record<MailKind, string> = { amount: 'an amount', person: 'something about a person', text: 'a text, and a name can stand in it' }

interface Asking {
  of: WordsOf
  mail?: AskMail
  outside?: Outside
}

/** Whose email this place belongs to: a question, or the approval of an action. */
function askingAt(known: Known, file: string, path: ProblemPath): Asking | null {
  const { part, id } = partOfPath(file)!
  if (part === 'actions') {
    const action = known.action(id!)!
    return needsApproval(action.approval) ? { of: { action }, mail: action.approval.mail, outside: action.approval.outside } : null
  }
  const workflow = known.workflow(id!)!
  const step = known.stepsOf(workflow).find(({ path: at }) => at.every((name, index) => name === path[index]) && ['mail', 'outside', 'question'].includes(String(path[at.length])))?.step
  return step?.kind === 'ask' ? { of: { workflow }, mail: step.mail, outside: step.outside } : null
}

/** Takes each place of the package, as `checkExpressions` finds them. */
export function checkMail(known: Known, { file, path, ...place }: Place & { file: string }, { checked, references }: PlaceCheck, add: Add): void {
  const [last, before, third] = [path.at(-1), path.at(-2), path.at(-3)]
  const isFact = path.at(-6) === 'mail' && third === 'facts'
  const isInMail = isFact || (path.at(-4) === 'mail' && third === 'texts' && (last === 'subject' || last === 'text'))
  const isOutside = path.includes('outside') && (third === 'people' || before === 'files')
  const isPage = path.at(-4) === 'mail' && third === 'texts' && last === 'page'
  const isQuestion = last === 'question' && file.startsWith('workflows/')
  if (place.form !== 'template' || !(isInMail || isOutside || isPage || isQuestion)) return
  const asking = askingAt(known, file, path)
  if (!asking) return
  if (isPage || isQuestion) {
    // without a page of its own, somebody outside reads the question
    if (!asking.outside || (isQuestion && asking.mail && languagesOf(asking.mail).every((language) => asking.mail!.texts[language]!.page !== undefined))) return
    const given = new Set(asking.outside.files)
    const parts = checked?.form === 'template' ? checked.checked.parts : []
    const unseen = new Set(parts.flatMap((part) => (typeof part !== 'string' && part.type.kind === 'text' && part.type.isFile && !given.has(part.text) ? [part.text] : [])))
    for (const name of unseen) {
      add({
        code: 'OUTSIDE_FILE_UNSEEN', file, path,
        message: `Somebody outside reads this, and ${name} is a file that they do not get. They see a number in place of its name.`,
        fix: `Write ${JSON.stringify(name)} into "outside.files", so that they can open it. Or take it out ${HERE}.`,
      })
    }
    return
  }
  if (isInMail) {
    const said = new Set<string>()
    for (const reference of references) {
      const kind = mailKindOf(known.pkg, asking.of, reference)
      if (kind === null || asking.mail!.allow?.includes(kind) || said.has(reference.text)) continue
      said.add(reference.text)
      add({
        code: 'MAIL_VALUE', file, path,
        message: `${reference.text} is ${IS[kind]}. An email holds it only when the package names this kind and the area allows it, because many people can read a mailbox.`,
        fix: `Take ${reference.text} out ${HERE}, and write it into "page", which only a code opens. Or write "allow: [${[...(asking.mail!.allow ?? []), kind].join(', ')}]" beside "texts", when the area allows it.`,
      })
    }
    return
  }
  const fixed = references.length === 0
  if (last === 'email' && fixed) {
    if (checkData({ type: 'string', format: 'email' }, place.text).length > 0) add({ code: 'OUTSIDE_ADDRESS', file, path, message: `"${place.text}" is not an email address, so nobody would be asked.`, fix: `Write one address ${HERE}, such as "audit@auditor.example", or take it from the case: "\${input.contact}".` })
  }
  if (last === 'language') {
    const has = languagesOf(asking.mail!)
    const type = checked?.form === 'template' ? checked.checked.type : null
    const possible = fixed ? [place.text] : type?.kind === 'text' ? (type.oneOf ?? []) : []
    // a language that nobody can write around the words is one that falls back to the first
    const missing = possible.filter((language) => !has.some((one) => one === language) && (fixed || MAIL_LANGUAGES.some((one) => one === language)))
    if (missing.length > 0) {
      add({
        code: 'OUTSIDE_LANGUAGE', file, path,
        message: `The email has no text in ${listed(missing)}, so this person would get the one in "${has[0]}".`,
        fix: `Write a subject and a text for ${listed(missing)} into "mail.texts", or ${fixed ? `write "${has[0]}" ${HERE}` : `take ${listed(missing)} out of the choices that this value has`}. Possible are ${listed(MAIL_LANGUAGES)}.`,
      })
    }
  }
  if (before === 'files' && checked?.form === 'template' && !(checked.checked.parts.length === 1 && checked.checked.type.kind === 'text' && checked.checked.type.isFile)) {
    add({
      code: 'OUTSIDE_NO_FILE', file, path,
      message: `"${place.text}" is no file that a person gave, so nobody could open it.`,
      fix: `Write one reference to a field with "format: file" ${HERE}, such as "\${input.report}", or take it out.`,
    })
  }
}

/** What cannot be taken back is never approved by somebody outside alone. */
export function checkOutside({ pkg }: Known, add: Add): void {
  for (const { id, effect, approval } of Object.values(pkg.actions)) {
    if (effect !== 'final' || !needsApproval(approval) || !approval.outside || approval.people === 2) continue
    add({
      code: 'OUTSIDE_ALONE', file: filePath('actions', id), path: ['approval', 'outside'],
      message: `The action "${id}" cannot be taken back, and one yes is enough for it. Somebody outside could approve it alone.`,
      fix: `Write "people: 2" ${HERE.replace('in line', 'beside "outside", in line')}, so that one of the two is ours. Or take "outside" out, and ask them in a step "ask" before.`,
    })
  }
}
