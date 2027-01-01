/**
 * The terminals of an editor that a chat is used from (CLI-3, docs/terminal/acp.md): a person watches there what a command of the agent writes, while
 * it runs, and can stop it.
 *
 * The command itself runs where it always does, as a child of the engine: its rights, its sandbox, its limits and its environment are the same, and
 * whatever the editor does, it runs once. What it writes goes into a file, and the terminal of the editor shows that file as it grows. The text of the
 * command is never given to the editor as something to run: some put the parts of a command line together for a shell, which would run it again.
 *
 * A command has a folder of its own, which only this person can read:
 *   `command`         its text, as it is shown
 *   `out`             what it wrote
 *   `pid`             its process, where a shell says it
 *   `code`            it is over, with this exit code
 *   `agents-command`  the program for the terminal
 *   `seen`            that program ran
 *   `stop`            the person closed the terminal: the command should stop
 */
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface ShownCommand {
  callId: string
  cwd: string
  folder: string
}

/** What a terminal runs to show it, with /bin/sh: the folder may lie where nothing can be started */
export const AGENTS_COMMAND = 'agents-command'
/** As a shell says it that somebody stopped with Ctrl+C */
export const STOPPED = 130
export const STOPPED_IN_EDITOR = '[The person stopped this command in the editor.]'
/** What is written into a command line has an end: Linux takes 128 KB for one */
const LONGEST = 32_000
/** The terminal has shown the end of it long before */
const KEPT_MS = 5_000

/** Writes what is new in `out` until `code` is there and all is written. `when_waiting` is called in between. */
const FOLLOWS = `n=0
while :; do
  over=''
  [ -e "$d/code" ] && over=1
  s=$({ wc -c < "$d/out"; } 2> /dev/null)
  s=$((\${s:-0} + 0))
  if [ "$s" -gt "$n" ]; then tail -c "+$((n + 1))" "$d/out" | head -c "$((s - n))"; n=$s; fi
  [ -n "$over" ] && break
  [ -d "$d" ] || exit ${STOPPED}
  when_waiting
  sleep 0.1
done
code=''
{ read -r code < "$d/code"; } 2> /dev/null
`

const FOR_THE_TERMINAL = `# Shows what a command of the agent writes, while it runs. The command runs in the engine of Nexgile, and closing this terminal stops it.
d=\${0%/*}
trap '{ : > "$d/stop"; } 2> /dev/null; exit ${STOPPED}' HUP INT TERM
[ -d "$d" ] || exit ${STOPPED}
: > "$d/seen"
cat "$d/command"
gone=0
# Whoever killed it did not say so
when_waiting() {
  [ -s "$d/pid" ] && ! kill -0 "$(cat "$d/pid")" 2> /dev/null || return 0
  gone=$((gone + 1))
  [ "$gone" -lt 20 ] || exit ${STOPPED}
}
${FOLLOWS}exit "\${code:-${STOPPED}}"
`

const FOR_THE_AGENT = `# Gives the agent what its command writes, while it runs, and stops the command when the person did so in the editor.
d=\${0%/*}
stopped=0
all=''
# The shell first, so that it begins nothing new
find_all() { all="$all $1"; for child in $(pgrep -P "$1" 2> /dev/null); do find_all "$child"; done; }
is_any_alive() { for one in $all; do kill -0 "$one" 2> /dev/null && return 0; done; return 1; }
# Three seconds to end in order
when_waiting() {
  if [ "$stopped" = 0 ]; then
    [ -e "$d/stop" ] && [ -s "$d/pid" ] || return 0
    find_all "$(cat "$d/pid")"
    for one in $all; do kill -TERM "$one" 2> /dev/null; done
  fi
  stopped=$((stopped + 1))
  [ "$stopped" = 30 ] && for one in $all; do kill -KILL "$one" 2> /dev/null; done
  return 0
}
${FOLLOWS}[ "$stopped" = 0 ] && exit 0
while [ "$stopped" -le 30 ] && is_any_alive; do when_waiting; sleep 0.1; done
printf '\\n%s\\n' '${STOPPED_IN_EDITOR}'
`

const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`

/** A text that moves the cursor or hides a part of itself would show another command than the one that runs. */
const shownAs = (command: string): string => `$ ${command.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '\u00b7')}\n`

/**
 * The command for the shell of an engine that gives us no other way in (bash or zsh): it does the same with the same exit code and ends in the same folder.
 * Where the folder cannot be written, as in a sandbox, it runs as it is.
 */
export function commandThatShows(folder: string, command: string): string {
  return `__nexgile=${quoted(folder)}
__nexgile_run=${quoted(command)}
if ( : >> "$__nexgile/out" ) 2> /dev/null; then
/bin/sh "$__nexgile/follow" < /dev/null &
__nexgile_follow=$!
(
sh -c 'echo $PPID' > "$__nexgile/pid"
eval "$__nexgile_run"
__nexgile_code=$?
pwd -P > "$__nexgile/cwd"
exit $__nexgile_code
) >> "$__nexgile/out" 2>&1
__nexgile_code=$?
echo $__nexgile_code > "$__nexgile/code.new" && mv "$__nexgile/code.new" "$__nexgile/code"
wait $__nexgile_follow
[ -s "$__nexgile/cwd" ] && cd "$(cat "$__nexgile/cwd")"
( exit $__nexgile_code )
else
eval "$__nexgile_run"
fi`
}

/** It is over. Whoever said so first is right. */
export function sayOver(folder: string, code: number): void {
  try {
    if (!existsSync(folder) || existsSync(join(folder, 'code'))) return
    const beside = join(folder, 'code.new')
    writeFileSync(beside, `${code}\n`, { mode: 0o600 })
    renameSync(beside, join(folder, 'code'))
  } catch {
    // Without the folder its terminal ends by itself
  }
}

function isGoingOn(folder: string): boolean {
  if (existsSync(join(folder, 'code'))) return false
  try {
    return process.kill(Number(readFileSync(join(folder, 'pid'), 'utf8')), 0)
  } catch {
    return false
  }
}

/** Folders that go a moment later, or with this process */
const leaving = new Set<string>()
const remove = (folder: string): void => { leaving.delete(folder); rmSync(folder, { recursive: true, force: true }) }
let isWatchingExit = false

export class EditorTerminals {
  private readonly calls = new Map<string, { folder: string; command: string; goesOn: boolean }>()

  /** `show`: the editor opens a terminal for this command. */
  constructor(private readonly show: (one: ShownCommand) => void, private readonly base = existsSync('/tmp') ? '/tmp' : tmpdir(), private readonly system: NodeJS.Platform = process.platform) {}

  /** A command is about to run: the folder for what it writes. Null: it is not shown. */
  begin(callId: string, command: string, cwd: string): string | null {
    // An editor may hand the path to a shell without quotes
    if (this.system === 'win32' || command.length > LONGEST || this.calls.has(callId) || !/^[\w./-]+$/.test(this.base)) return null
    let folder: string | undefined
    try {
      folder = mkdtempSync(join(this.base, 'nexgile-command-'))
      for (const [name, text] of [['command', shownAs(command)], [AGENTS_COMMAND, FOR_THE_TERMINAL], ['follow', FOR_THE_AGENT]] as const) writeFileSync(join(folder, name), text, { mode: 0o600 })
    } catch {
      if (folder) remove(folder)
      return null
    }
    if (!isWatchingExit) process.once('exit', () => { for (const one of leaving) remove(one) })
    isWatchingExit = true
    leaving.add(folder)
    this.calls.set(callId, { folder, command, goesOn: false })
    this.show({ callId, cwd, folder })
    return folder
  }

  /** The command of this call as the model wrote it. */
  commandOf(callId: string): string | undefined {
    return this.calls.get(callId)?.command
  }

  /** The call is answered. `goesOn`: its command runs on in the background, and is shown there until it ends. */
  end(callId: string, goesOn = false): void {
    const one = this.calls.get(callId)
    if (!one) return
    one.goesOn = goesOn
    if (!goesOn) sayOver(one.folder, STOPPED)
  }

  /** The turn is over, or the editor is gone (`isAll`). */
  endAll(isAll = false): void {
    for (const [callId, { folder, goesOn }] of this.calls) {
      if (goesOn && !isAll && isGoingOn(folder)) continue
      this.calls.delete(callId)
      sayOver(folder, STOPPED)
      setTimeout(() => remove(folder), KEPT_MS).unref()
    }
  }
}
