/**
 * The commands of the agent in the terminals of the editor: while one runs, a person watches there what it writes, and closing the terminal stops it.
 * The terminal only shows it; the command runs in the engine (`agent/editor/terminals.ts` in shared says how the two find each other).
 */
import { AGENTS_COMMAND, type ShownCommand } from '@nexgile/shared/agent/editor'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSmall } from '../screen/read-small'
import { clean } from '../screen/text'
import type { Peer } from './json-rpc'

/** What the editor keeps of it, from its end */
const KEEPS_BYTES = 1_000_000

interface Terminal {
  id: string
  folder: string
  /** It was in a step while that one ran */
  isShown: boolean
  /** What the step says at its end: it keeps the terminal, or has its text */
  end?: 'terminal' | 'text'
  hasExited: boolean
  isReleased: boolean
}

export class CommandTerminals {
  private readonly byCall = new Map<string, Terminal>()

  constructor(private readonly place: { peer: Peer; sessionId: string; onChange(): void }) {}

  /** Opens one. Whatever goes wrong with it is no matter of the command: what that wrote stands in its step then. */
  async open({ callId, cwd, folder }: ShownCommand): Promise<void> {
    const { peer, sessionId, onChange } = this.place
    const made = await peer.request<{ terminalId?: unknown } | null>('terminal/create', { sessionId, command: '/bin/sh', args: [join(folder, AGENTS_COMMAND)], cwd, outputByteLimit: KEEPS_BYTES }).catch(() => null)
    if (typeof made?.terminalId !== 'string') return
    const terminal: Terminal = { id: made.terminalId, folder, isShown: false, hasExited: false, isReleased: false }
    this.byCall.set(callId, terminal)
    onChange()
    const hasEnded = await peer.request('terminal/wait_for_exit', { sessionId, terminalId: terminal.id }).then(() => true, () => false)
    const has = (name: string) => existsSync(join(folder, name))
    // It was closed in a way that its program could not say any more
    if (hasEnded && has('seen') && !has('code')) try { writeFileSync(join(folder, 'stop'), '') } catch { /* The command is over */ }
    terminal.hasExited = true
    onChange()
    this.release(terminal)
  }

  /** A step that had the terminal goes on showing it. But an editor does not know it any more, and leaves out what names it: so it goes after the step's last words. */
  private release(terminal: Terminal): void {
    if (terminal.isReleased || !terminal.hasExited || !terminal.end) return
    terminal.isReleased = true
    void this.place.peer.request('terminal/release', { sessionId: this.place.sessionId, terminalId: terminal.id }).catch(() => {})
  }

  /** The terminal that the step of this call shows. `isReleased`: the editor was told about it for the last time. */
  of(callId: string, isOver: boolean): { id: string; isReleased: boolean } | null {
    const terminal = this.byCall.get(callId)
    if (!terminal) return null
    if (!isOver) terminal.isShown = true
    // One that opened after the step had its text comes too late; and where nothing can be written beside the command, as in a sandbox, it stayed empty
    else terminal.end ??= terminal.isShown && existsSync(join(terminal.folder, 'out')) ? 'terminal' : 'text'
    // Whoever asks sends the step at once
    if (isOver) queueMicrotask(() => this.release(terminal))
    return terminal.end === 'text' ? null : terminal
  }

  /** What an answer says that the terminal does not show, such as that the time was over. */
  notIn(callId: string, answer: string): string {
    const shown = new Set(clean(readSmall(join(this.byCall.get(callId)?.folder ?? '', 'out')) ?? '').split('\n').map((line) => line.trim()))
    return answer.split('\n').filter((line) => line.trim() && !shown.has(line.trim())).join('\n')
  }
}
