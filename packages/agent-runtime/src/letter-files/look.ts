/**
 * "Please see the attached letter" (#2215, docs/agents/letters-in-files.md): what programs look for in the mails that come in, they look for in an attached
 * letter too, when an agent reads it: that somebody was hurt or has died, what somebody asks about their own data, and by when they want something. Nearly every letter
 * says nothing of the kind, and then nobody asks the database.
 */
import { type Danger, dangersIn } from '@nexgile/agent-spec/danger'
import { isOfOther, isToSender, type LetterInFile, writerOf } from '@nexgile/agent-spec/letters'
import { asksAboutOwnData } from '@nexgile/agent-spec/own-data'
import { wishesIn } from '@nexgile/agent-spec/how-to-reach'
import { saysOfThemselves } from '@nexgile/agent-spec/their-word'
import { deathsIn } from '@nexgile/agent-spec/passed-away'
import { setDaysIn } from '@nexgile/agent-spec/set-days'
import type { FileOfCase } from '../agent-step/index.ts'
import type { Clock, ContentChecks, Json, JsonObject, Observations, RunScope } from '../contracts/index.ts'
import { KINDS_FOR_WORK } from '../contracts/index.ts'
import type { CameIn, LetterDangers } from '../danger/reports.ts'
import { tellWishes } from '../how-to-reach/told.ts'
import { claimsInWords } from '../their-word/letters.ts'
import { tellClaims } from '../their-word/told.ts'
import { fileOfCase } from '../people/case-files.ts'
import type { LetterAsks } from '../person-requests/asks.ts'
import { cameInAnswer, cameInInput, type Letter, namedLettersOfAnswer } from '../person-requests/letters.ts'
import type { PromisedInWork } from '../promises/told.ts'
import type { WantedDays } from '../promises/wanted.ts'
import { getRun, getTurnOfRun, type LetterAsk, listObservations, publicIdOf, startOfRun, type Store } from '../store/index.ts'
import { lettersOfFile } from './letters-of-file.ts'

/** What an agent has to know of the letters in a file that it reads. A type and no interface: a step of a run keeps it. */
export type HeardInFile = { danger?: Danger[]; ownData?: LetterAsk[]; promised?: PromisedInWork; /** What it hears of how the writer wants to be reached (docs/agents/how-to-reach.md). */ wishes?: string[]; /** What it hears of what the writer says of themselves (docs/agents/their-word.md). */ claims?: string[] }

export interface FileLookedAt {
  scope: RunScope
  /** Its number. */
  id: string
  file: FileOfCase
  /** What the area hides from agents gets a sign. Null: the rules of the area do not let it in. */
  hide(texts: string[]): Promise<string[] | null>
}

export interface LettersInFilesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  content: Pick<ContentChecks, 'reveal'>
  observations: Pick<Observations, 'answers'>
  dangers: LetterDangers
  ownData: LetterAsks
  wanted: WantedDays
}

type Came = Letter & { names: string[] }
/** With what a file came, or why nobody looks for it: null. */
interface Origin {
  came: Came
  /** The letters beside it, when it stood among those of several people. */
  among: ReturnType<typeof namedLettersOfAnswer>
  mail: CameIn | null
  /** A colleague has given it to an agent in their conversation: nobody knows whether it came or goes out, and they have it before them. */
  isOfColleague: boolean
  /** It came with a message of a conversation. */
  isTalk: boolean
}
/** An agent reads an attached file soon after the answer that brought it. */
const MOST_ANSWERS = 20

export class LettersInFiles {
  constructor(private readonly options: LettersInFilesOptions) {}

  /** Writes down what stands there, and gives what the agent has to hear. Read once more it says the same, and nothing is written twice. */
  async look({ scope, id, file, hide }: FileLookedAt): Promise<HeardInFile> {
    const letters = lettersOfFile(file)
    const today = this.options.clock.now().toISOString().slice(0, 10)
    const year = Number(today.slice(0, 4))
    const telling = letters.filter(({ text, day }) => dangersIn(text).length > 0 || asksAboutOwnData(text).length > 0 || deathsIn(text, { year }).length > 0 || setDaysIn(text, day ?? today).length > 0 || wishesIn(text).length > 0 || saysOfThemselves(text).length > 0)
    if (telling.length === 0) return {}
    const origin = await this.originOf(scope, id)
    if (origin === null) return {}
    const { came, among, mail, isOfColleague, isTalk } = origin
    const { areaId, caseId } = scope
    const sender = [came.name, came.sender, came.contact].flatMap((one) => one ?? [])
    const all = telling.map((one) => ({ isToThem: isToSender(one, sender), letter: letterOf(one, { came, id, caseId, sender }) }))
    // what we have written to them asks nothing and sets us no day. That somebody was hurt is looked at all the same: nobody knows whom it was told
    const toUs = all.flatMap(({ isToThem, letter }) => (isToThem ? [] : [letter]))
    const { dangers, ownData, wanted } = this.options
    const danger = dangers.find(areaId, () => all.map(({ letter }) => letter), among)
    const asks = ownData.find(areaId, () => toUs, { among, isOfColleague, isTalk })
    const days = isOfColleague ? [] : wanted.find(areaId, () => toUs)
    const wished = isOfColleague ? null : tellWishes(toUs.flatMap(({ text }) => wishesIn(text)), isTalk)
    const claimed = isOfColleague ? null : tellClaims(toUs.flatMap(({ text }) => claimsInWords(text)))
    const wishes = { ...(wished !== null && { wishes: [wished] }), ...(claimed !== null && { claims: [claimed] }) }
    const texts = [...new Set([...danger.flatMap(({ sentences, letter: { name } }) => [...sentences, name ?? '']), ...asks.flatMap(({ sentence, letter: { name }, died }) => [sentence, name ?? '', ...(died?.marks.map(({ is }) => is) ?? [])]), ...days.map(({ sentence }) => sentence)])].filter((text) => text !== '')
    if (texts.length === 0) return { ...wishes }
    const hidden = await hide(texts)
    if (hidden === null) return {}
    const shown = new Map(texts.map((text, index) => [text, hidden[index]!]))
    const of = <Found extends { letter: { name: string | null } }>(found: Found): Found => ({ ...found, letter: { ...found.letter, name: found.letter.name && shown.get(found.letter.name)! } })
    const isHere = mail !== null && mail.runId === scope.runId
    const withPeople = await dangers.keep(scope, danger.map((one) => ({ ...of(one), sentences: one.sentences.map((text) => shown.get(text)!) })), (isHere && mail.readIn) || undefined, mail ?? undefined)
    const asked = await ownData.keep(scope, asks.map((one) => ({ ...of(one), sentence: shown.get(one.sentence)!, ...(one.died && { died: { ...one.died, marks: one.died.marks.filter(({ is }) => shown.get(is) === is) } }) })))
    const promised = await wanted.keep(scope, days.map((one) => ({ ...one, sentence: shown.get(one.sentence)! })))
    return { ...(withPeople.length > 0 && { danger: withPeople }), ...(asked.length > 0 && { ownData: asked }), ...(promised && { promised }), ...wishes }
  }

  /** Null: nobody outside has sent it. An agent has written it, it lies in a folder of a system, or somebody tries a draft. */
  private async originOf(scope: RunScope, id: string): Promise<Origin | null> {
    const { store, content } = this.options
    const { areaId, caseId, runId } = scope
    const found = await store.inArea(areaId, async (tx) => {
      const file = await fileOfCase(tx, caseId, id)
      const now = await getRun(tx, runId)
      if (file === null || now === null || now.isTry) return null
      if (file.ofAnswer) return { kind: 'answer' as const, at: file.ofAnswer.addedAt }
      const { givenBy, runId: of, addedAt } = file.ofRun!
      if (of === null || givenBy.kind === 'agent' || givenBy.kind === 'workflow') return null
      const run = await getRun(tx, of)
      if (run === null) return null
      if (givenBy.kind === 'connection') {
        const away = (at: Date): number => Math.abs(at.getTime() - addedAt.getTime())
        const reads = (await listObservations(tx, of)).filter(({ tool, deletedAt }) => tool.kind !== 'code' && deletedAt === null).toSorted((a, b) => away(a.at) - away(b.at)).slice(0, MOST_ANSWERS)
        return { kind: 'connection' as const, run, reads: reads.map((one) => one.id) }
      }
      const turn = await getTurnOfRun(tx, of)
      return { kind: 'input' as const, run, talker: turn?.personId ?? null, at: (await startOfRun(tx, of))?.happenedAt ?? run.createdAt }
    }, 'letter_files.origin')
    if (found === null) return null
    if (found.kind === 'answer') return { came: { ...NOBODY, at: found.at, by: 'page' }, among: [], mail: null, isOfColleague: false, isTalk: false }
    const ofRun = { ...scope, runId: found.run.id, caseId: found.run.caseId }
    if (found.kind === 'connection') {
      for (const readIn of found.reads) {
        const [answer] = await this.options.observations.answers(ofRun, [readIn])
        if (!answer || !JSON.stringify(answer.output).includes(id)) continue
        const raw = await this.reveal(ofRun, answer.output)
        const came = cameInAnswer(answer.output, raw, id)
        return came && { came: { ...came, at: came.at ?? new Date(answer.at) }, among: namedLettersOfAnswer(answer.output, raw), mail: { runId: found.run.id, readIn }, isOfColleague: false, isTalk: false }
      }
      return null
    }
    const mail = { runId: found.run.id, readIn: '' }
    // the file came with a message, and its words say nothing of who has written the letter
    if (found.talker !== null) return { came: { ...NOBODY, at: found.at, by: 'page', sender: publicIdOf(found.talker) === null ? null : found.talker }, among: [], mail, isOfColleague: publicIdOf(found.talker) === null, isTalk: true }
    const input = (await store.load(areaId, found.run.input)) as JsonObject
    const raw = (await content.reveal({ areaId, caseId: found.run.caseId, value: input, kinds: KINDS_FOR_WORK })).value
    return { came: cameInInput(input, raw, id, found.at), among: [], mail, isOfColleague: false, isTalk: false }
  }

  private async reveal({ areaId, caseId }: RunScope, value: Json): Promise<Json> {
    return (await this.options.content.reveal({ areaId, caseId, value, kinds: KINDS_FOR_WORK })).value
  }
}

const NOBODY = { text: '', sender: null, name: null, contact: null, names: [] as string[] }

/** What a colleague passes on and what a scanner sends is the letter of whoever has signed it. That name alone is one person only within this case. */
function letterOf(letter: LetterInFile, { came, id, caseId, sender }: { came: Came; id: string; caseId: string; sender: readonly string[] }): Came {
  const writer = writerOf(letter)
  const isOther = isOfOther(writer, sender)
  return {
    ...came, text: letter.text, names: [...came.names, id.toLowerCase()], file: { id, cameFrom: came.sender }, ...(letter.day !== null && { day: letter.day }),
    ...(isOther && { name: writer, sender: `${writer!.toLowerCase()} (${caseId})`, ...(letter.from !== null && { contact: null }) }),
  }
}
