/**
 * The secrets of the workspace itself that somebody replaced, deleted or added while a chat's program works (LST, #2305; docs/cloud/organisation-settings.md#when-a-workspace-gets-a-change).
 * A program keeps the variables that it began with, and a thread can work for hours in one turn. So each chat has a file that its next command reads first
 * (`@nexgile/shared/sandbox/session-secrets`), with what changed since its program began.
 *
 * The file asks each variable whether it still has a replaced value, and changes no other one: what the workstream, a hook, a person's own secret or the command
 * itself set under that name stays. A chat reads of no secret that its rules keep from it (CTL-6), and a program that begins anew finds the file empty.
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { CHANGED_SECRETS_ENV, changedSecretsFolder, OWN_SECRETS_FILES } from '@nexgile/shared/sandbox'
import { logEvent } from '../log.ts'
import { put, quoted } from './files.ts'

type Variables = Readonly<Record<string, string>>

interface Change {
  /** What its commands may still have. */
  before: Set<string>
  /** Or they have no such variable. */
  wasAway: boolean
}

export interface ChangedSecretsOptions {
  root: string
  /** The variables that every command of the workspace begins with now. */
  everybodys(): Variables
  /** Those of the names that the rules of this chat take away. */
  ruledOut(names: string[], sessionId: string): string[]
}

export class ChangedSecrets {
  private readonly chats = new Map<string, { changes: Map<string, Change>; written: string }>()
  private last: Variables = {}

  constructor(private readonly o: ChangedSecretsOptions) {}

  env = (sessionId: string): Record<string, string> => ({ [CHANGED_SECRETS_ENV]: changedSecretsFolder(this.o.root, sessionId) })

  /** The chat's program begins, with the variables as they are. */
  begins(sessionId: string): void {
    this.chats.set(sessionId, { changes: new Map(), written: '' })
    this.last = this.o.everybodys()
    const folder = changedSecretsFolder(this.o.root, sessionId)
    try {
      // the folder stays the same one: what was given it before sees no other
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      rmSync(join(folder, OWN_SECRETS_FILES.shell), { force: true })
    } catch (error) {
      notWritten(error)
    }
  }

  happened(): void {
    const before = this.last
    const after = (this.last = this.o.everybodys())
    const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name] && /^[A-Za-z_]\w*$/.test(name))
    if (names.length === 0) return
    for (const { changes } of this.chats.values()) {
      for (const name of names) {
        const change = changes.get(name) ?? { before: new Set(), wasAway: false }
        if (before[name]) change.before.add(before[name])
        else change.wasAway = true
        changes.set(name, change)
      }
    }
    this.write()
  }

  /** What is in the files, as the rules of each chat are now. */
  write(): void {
    const now = this.o.everybodys()
    for (const [sessionId, chat] of this.chats) {
      if (chat.changes.size === 0) continue
      const out = new Set(this.o.ruledOut([...chat.changes.keys()], sessionId))
      const text = [...chat.changes].filter(([name]) => !out.has(name)).flatMap(([name, change]) => linesOf(name, change, now[name])).join('\n')
      if (text === chat.written) continue
      try {
        put(join(changedSecretsFolder(this.o.root, sessionId), OWN_SECRETS_FILES.shell), `${text}\n`)
        chat.written = text
      } catch (error) {
        notWritten(error)
      }
    }
  }

  forget(sessionId: string): void {
    this.chats.delete(sessionId)
    rmSync(changedSecretsFolder(this.o.root, sessionId), { recursive: true, force: true })
  }
}

function linesOf(name: string, { before, wasAway }: Change, now: string | undefined): string[] {
  const then = now === undefined ? `unset -v ${name}` : `export ${name}=${quoted(now)}`
  const old = [...before].filter((value) => value !== now)
  return [
    ...(old.length > 0 ? [`case "\${${name}-}" in ${old.map(quoted).join('|')}) ${then} ;; esac`] : []),
    ...(wasAway && now !== undefined ? [`[ -n "\${${name}+x}" ] || ${then}`] : []),
  ]
}

const notWritten = (error: unknown): void => logEvent('own_secrets.files', { result: 'not_written', reason: error instanceof Error ? error.message.slice(0, 200) : 'error' }, 'error')
