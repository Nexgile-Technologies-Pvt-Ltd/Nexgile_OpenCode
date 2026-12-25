/** What a command is. The frame (`run.ts`) reads the arguments, prints the result and makes the exit code. */
import type { ExitCode } from './exit.ts'
import type { Finding, Hidden } from './findings.ts'

/** The world around a command, so that nothing here reads `process`. */
export interface Surroundings {
  /** The folder in which somebody stands. */
  cwd: string
  env: Record<string, string | undefined>
  /**
   * Asks the person, after it has shown these lines. Null without a terminal, and with `--yes` or `--json`: then nothing waits for an answer
   * that never comes.
   */
  ask: ((question: string, before?: readonly string[]) => Promise<string>) | null
  /** Reads what the person types while the command goes on, line by line. Everything that is told stands above it. Null as `ask`. */
  listen: ((onLine: (line: string) => void) => Typing) | null
  /** Says at once how far a long work is. The rest of the answer comes at the end. Not there with `--json`. */
  tell?(line: string): void
  /** Aborted by Ctrl+C, and when the system ends the program. From the first call on, the command itself has to come to its end then. */
  untilStopped(): AbortSignal
  windows: boolean
}

/** Somebody types while a command goes on. */
export interface Typing {
  /** Waits for the next line, with this text before it. What the person has typed so far stays. */
  prompt(text: string): void
  close(): void
}

export interface Option {
  /** What stands after it, such as `<file>`. Without it, the option is a switch. */
  value?: string
  /** It can be there more than once. The command finds it in `lists` then. */
  many?: true
  /** One sentence for `--help`. */
  says: string
}

/** What was typed after the name of the command. */
export interface Call {
  /** What stands without a name, such as the folder. */
  words: string[]
  options: Record<string, string>
  lists: Record<string, string[]>
  switches: ReadonlySet<string>
}

export interface Result {
  exit: ExitCode
  /** The answer for programs, printed with `--json`. */
  json: Record<string, unknown>
  /** The answer for people: what was asked for. */
  lines?: string[]
  /** What else a person should know. It goes to the error output, so that it is not in the way of a pipe. */
  notes?: string[]
  /** What is wrong with the package. `check` was asked for them; in every other command they are why it did not work. */
  findings?: Finding[]
  /** How many more there are. */
  hidden?: Hidden
}

export interface Command {
  name: string
  /** One line in the list of commands. */
  summary: string
  /** What stands after the name: `[folder]`. */
  words?: string
  /** At most so many. */
  mostWords?: number
  options?: Record<string, Option>
  /** Whole command lines with a word about each. */
  examples: Array<{ line: string; says: string }>
  /** More than the list above can say. */
  more?: string
  /** Every exit code that the command can give, with its reason. A test calls the command for each one. */
  exits: Partial<Record<ExitCode, string>>
  run(call: Call, around: Surroundings): Promise<Result>
}
