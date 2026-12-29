/** The 200 made-up answers, held against what was read: how many false sentences are found, and how many right answers are held up. */
import { createHash } from 'node:crypto'
import { isEnough } from '@nexgile/agent-spec/claims'
import { holdAnswer } from '../hold-answer.ts'
import { madeUp, SCENES, type Scene, type Wrong } from './answers.ts'

export interface Counted {
  /** Answers with a false sentence. `found`: the false sentence has no source. */
  wrong: number
  found: number
  /** Of them, found without a model. */
  byProgram: number
  /** Right answers, and those of them where a sentence that claims something has no source. */
  right: number
  heldUp: number
  /** Of the right answers, those that would wait for a person with a limit of 80 %. */
  waits: number
  notFound: Array<{ scene: string; sentence: string; how: Wrong }>
  heldFor: Array<{ scene: string; sentence: string }>
}
type Asks = (key: string, question: { instructions: string; text: string; before?: { answer: string; message: string }; mostTokens: number }) => Promise<string>

/** `ask` hears a key that is the same for the same question. */
export async function held(ask: Asks, { scenes = SCENES, from = 0, to = scenes.length, tell = () => {} }: { scenes?: readonly Scene[]; from?: number; to?: number; tell?(line: string): void } = {}): Promise<Counted> {
  const counted: Counted = { wrong: 0, found: 0, byProgram: 0, right: 0, heldUp: 0, waits: 0, notFound: [], heldFor: [] }
  for (const scene of scenes.slice(from, to))
    for (const answer of scene.answers)
      for (const isWrong of [false, true]) {
        const { text, wrong } = madeUp(answer, isWrong)
        // what the program finds alone is found whatever a model says, so nobody asks one about it
        const alone = wrong === null ? [] : (await holdAnswer([{ field: '', text }], scene.sources, () => Promise.resolve({ text: '' }))).claims.filter((one) => wrong.includes(one.text) && one.missing.length > 0)
        if (alone.length > 0) {
          counted.wrong++
          counted.found++
          counted.byProgram++
          tell(`found     ${answer.wrong[2].padEnd(8)} ${scene.name}, by the program: ${wrong}`)
          continue
        }
        const { claims, share } = await holdAnswer([{ field: '', text }], scene.sources, async (_nth, question) => ({
          text: await ask(createHash('sha256').update(JSON.stringify([question.instructions, question.text, question.before ?? null])).digest('hex').slice(0, 16), question),
        }))
        const without = claims.filter(({ is }) => is === 'none' || is === 'unknown')
        if (wrong !== null) {
          const found = without.filter((one) => wrong.includes(one.text))
          counted.wrong++
          if (found.length > 0) counted.found++
          else counted.notFound.push({ scene: scene.name, sentence: wrong, how: answer.wrong[2] })
          tell(`${found.length > 0 ? 'found    ' : 'NOT FOUND'} ${answer.wrong[2].padEnd(8)} ${scene.name}: ${wrong}`)
          for (const one of without) if (!found.includes(one)) tell(`   and also: ${one.text} ${one.missing.join('|')}`)
        } else {
          counted.right++
          if (without.length > 0) counted.heldUp++
          if (!isEnough(share, '0.8')) counted.waits++
          for (const one of without) {
            counted.heldFor.push({ scene: scene.name, sentence: one.text })
            tell(`HELD UP   ${scene.name}: ${one.text} ${one.missing.join('|')}`)
          }
        }
      }
  tell(JSON.stringify({ ...counted, notFound: counted.notFound.length, heldFor: counted.heldFor.length }))
  return counted
}
