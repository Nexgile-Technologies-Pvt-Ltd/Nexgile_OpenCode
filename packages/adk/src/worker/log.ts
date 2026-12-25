/** What a worker and its functions write: one JSON object in each line, as programs that collect logs like it. */

export type Details = Record<string, unknown>
export interface Logger {
  info(message: string, details?: Details): void
  warn(message: string, details?: Details): void
  error(message: string, details?: Details): void
}

export type LogLine = { time: string; level: 'info' | 'warn' | 'error'; message: string } & Details

/** Takes a finished line. Without one of your own, the line goes to the standard output. */
export type WriteLine = (line: string) => void

const toOutput: WriteLine = (line) => {
  process.stdout.write(`${line}\n`)
}

/** A text that is shorter is no secret, and taking it out would make a line unreadable. */
const SHORTEST_SECRET = 4

/** Takes the secrets out of a text, also as they stand in JSON and in an address. */
export function hiding(secrets: Readonly<Record<string, string>>): (text: string) => string {
  const forms = Object.values(secrets).filter((secret) => secret.length >= SHORTEST_SECRET).flatMap((secret) => [secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret.toWellFormed())])
  // the longest first: one secret can be the beginning of another
  const unique = [...new Set(forms)].sort((a, b) => b.length - a.length)
  return (text) => unique.reduce((rest, form) => rest.replaceAll(form, '[hidden]'), text)
}

/** `about` is in each line. `hide` sees the whole line. */
export function createLogger(about: Details, { write = toOutput, hide = (text) => text }: { write?: WriteLine; hide?: (text: string) => string } = {}): Logger {
  const say = (level: LogLine['level']) => (message: string, details: Details = {}) => {
    const line = { time: new Date().toISOString(), level, message: String(message), ...about, ...details }
    let text: string
    try {
      text = JSON.stringify(line, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value))
    } catch {
      // a circle in it, or a value that cannot be written. A line of a log never ends a function
      text = JSON.stringify({ time: line.time, level, message: line.message, ...about, details: 'cannot be written' })
    }
    write(hide(text))
  }
  return { info: say('info'), warn: say('warn'), error: say('error') }
}
