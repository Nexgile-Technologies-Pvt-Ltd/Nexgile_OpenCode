/** The lines of an answer that arrives as NDJSON; an empty one only says that it goes on. */
export async function* readLines<Line>(response: Response): AsyncGenerator<Line> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('The answer has no body')
  const decoder = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const lines = rest.split('\n')
      // The last line is whole only when its end came
      rest = lines.pop()!
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as Line
      if (done) return
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
