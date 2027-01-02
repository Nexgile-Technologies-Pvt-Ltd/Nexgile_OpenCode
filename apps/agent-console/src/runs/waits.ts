/** Whom or what a run waits for, as sentences: `Waits for “finance lead” or Ada since 4 Dec 2026, 10:02`. */
import type { Answer } from '../api/client.ts'
import { plainWord, type TextKey, type Texts } from '../i18n/index.ts'

export type WaitsFor = Answer<'runs.list'>['runs'][number]['waitsFor'][number]

/** Why a call is made again at a time: the code of its outcome. */
const AGAIN: Readonly<Record<string, TextKey>> = {
  in_use: 'runs.waits.inUse', not_at_this_hour: 'runs.waits.morning', too_many_calls: 'runs.waits.tooManyCalls', day_used_up: 'runs.waits.dayUsedUp', still_at_work: 'runs.waits.stillAtWork',
}

/** One sentence for each approval, question, event, time, worker, agent of another platform, broken connection, file that is read, stop and model, in the order of the answer. `moment` writes a time for people. */
export function waitSentences({ t, language }: Pick<Texts, 't' | 'language'>, waitsFor: readonly WaitsFor[], moment: (at: string) => string): Array<{ id: string; text: string }> {
  const either = new Intl.ListFormat(language, { type: 'disjunction' })
  const quoted = (text: string | null): string => t('runs.quoted', { text: text ?? '' })
  // a role and its stand-in are two entries of the same approval
  return [...Map.groupBy(waitsFor, ({ about, id }) => `${about} ${id}`)].map(([id, asked]) => {
    const { about, name, key, pages, since: at, until: end } = asked[0]!
    const [since, until] = [moment(at), end === null ? '' : moment(end)]
    switch (about) {
      case 'time':
        return { id, text: t((key !== null && AGAIN[key]) || 'runs.waits.time', { since, until }) }
      case 'event':
        return { id, text: key === null ? t('runs.waits.event', { event: quoted(name), since, until }) : t('runs.waits.eventWithKey', { event: quoted(name), key: quoted(key), since, until }) }
      case 'worker':
        return { id, text: t('runs.waits.worker', { connection: quoted(name), name: quoted(key), since }) }
      case 'agent':
        return { id, text: t('runs.waits.agent', { agent: quoted(name), connection: quoted(key), since, until }) }
      case 'connection':
        return { id, text: key === null ? t('runs.waits.connection', { connection: quoted(name), since }) : t('runs.waits.connectionMissing', { connection: quoted(name), kind: key, since }) }
      case 'file':
        return { id, text: t(name === null ? 'runs.waits.fileUnnamed' : 'runs.waits.file', { file: quoted(name), ...pages!, since }) }
      case 'stop': {
        // the id of a run or of a release says nothing to a person, and the area is where they are
        const hasName = name !== null && key !== 'run' && key !== 'release'
        const values = { name: quoted(name), since, until }
        return { id, text: t(end === null ? (hasName ? 'runs.waits.stop' : 'runs.waits.held') : hasName ? 'runs.waits.stopUntil' : 'runs.waits.heldUntil', values) }
      }
      case 'model':
        return { id, text: t('runs.waits.model', { since }) }
      case 'approval':
      case 'question': {
        const who = either.format(new Set(asked.flatMap(({ role, people }) => (role === null || role.startsWith('person:') ? people : [quoted(role.replaceAll('-', ' '))]))))
        return { id, text: t(about === 'approval' ? 'runs.waits.approval' : 'runs.waits.question', { who, since }) }
      }
      default: return { id, text: plainWord(about) }
    }
  })
}
