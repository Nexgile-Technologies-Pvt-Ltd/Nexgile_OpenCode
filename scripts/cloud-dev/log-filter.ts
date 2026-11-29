/**
 * Line filter for the output of the stack's host services: the runner token never reaches the
 * terminal or a log file (OPS-01 step 3). Drops `NEXGILE_SERVER_TOKEN=` lines (the stand-in
 * runner prints its token that way, packages/server/src/index.ts) and replaces every known secret
 * value with `[redacted]`.
 */
export const TOKEN_LINE = /^\s*NEXGILE_SERVER_TOKEN=/

export function redactLine(line: string, secrets: string[]): string | null {
  if (TOKEN_LINE.test(line)) return null
  let out = line
  for (const secret of secrets) if (secret && out.includes(secret)) out = out.split(secret).join('[redacted]')
  return out
}

export interface LineFilter {
  write(chunk: Buffer | string): void
  flush(): void
}

/** Splits a byte stream into lines (a secret split across two chunks is still caught). */
export function createLineFilter(secrets: string[], emit: (line: string) => void): LineFilter {
  let buffer = ''
  const decoder = new TextDecoder()
  const out = (line: string) => {
    const filtered = redactLine(line.replace(/\r$/, ''), secrets)
    if (filtered !== null) emit(filtered)
  }
  return {
    write(chunk) {
      buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
      let index = buffer.indexOf('\n')
      while (index !== -1) {
        out(buffer.slice(0, index))
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
      }
    },
    flush() {
      buffer += decoder.decode()
      if (buffer) out(buffer)
      buffer = ''
    },
  }
}
