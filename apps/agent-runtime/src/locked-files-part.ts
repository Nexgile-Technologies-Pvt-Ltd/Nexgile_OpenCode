/** Files that open only with a password (docs/agents/locked-files.md): the passwords that an area has written down, and whom a run asks for one. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { DocumentReader } from '@nexgile/agent-runtime/documents'
import type { Files } from '@nexgile/agent-runtime/files'
import { LockedFiles, type OwnPassword, PasswordQuestions, type PasswordQuestionsDeps } from '@nexgile/agent-runtime/locked-files'
import type { RuntimeKeys, StoredRunRecord } from '@nexgile/agent-runtime/record'
import { type AreaSecrets, opensFiles, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Log } from './log.ts'

const EFFECT = 'files that open with it stay closed'

interface Base {
  store: Store
  keys: RuntimeKeys
  clock: Clock
  record: Pick<StoredRunRecord, 'appendIn'>
  files: Pick<Files, 'lookAt'>
  reader: Pick<DocumentReader, 'unlock'>
  secrets: Pick<AreaSecrets, 'readKey'>
  questions: PasswordQuestionsDeps['questions']
  areaSettings: Pick<AreaSettingsNow, 'of'>
  /** The tests of a package: a test gives the same result in every area. */
  isInTests: boolean
  log: Log
}

export function createLockedFiles({ store, keys, clock, record, files, reader, secrets, questions, areaSettings, isInTests, log }: Base): { locked: LockedFiles; passwordQuestions: PasswordQuestions } {
  /** The one that holds, and the one before it for as long as somebody has said when it was renewed. One that cannot be read keeps no other from being tried. */
  const passwordsOf = async (area: string): Promise<OwnPassword[]> => {
    const names = isInTests ? [] : Object.entries(areaSettings.of(area, 'secrets')).filter(([, one]) => opensFiles(one)).map(([name]) => name)
    const all = await Promise.all(names.map(async (name) => {
      try {
        return (await secrets.readKey(area, name, EFFECT)).map((value) => ({ name, value }))
      } catch (error) {
        if (!(error instanceof SecretUnreadable)) throw error
        // without a value it is not written down yet
        if (error.code !== 'not_there') log.warn('file_password_unreadable', { area, secret: name, why: error.message })
        return []
      }
    }))
    return all.flat()
  }
  const passwordQuestions = new PasswordQuestions({
    store, clock, questions,
    rulesOf: (area) => {
      const { ask, hours } = areaSettings.of(area, 'filePasswords')
      return isInTests || ask === undefined ? null : { role: ask, hours }
    },
    isOneNeeded: (area, file) => locked.isOneNeeded(area, file),
  })
  const locked = new LockedFiles({ store, keys, clock, record, files, reader, passwordsOf, onOpened: (area, file) => passwordQuestions.opened(area, file) })
  return { locked, passwordQuestions }
}
