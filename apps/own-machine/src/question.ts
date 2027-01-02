/** MCH-9 (#2334), MCH-11 (#2336): what a person types at the console before something that cannot be taken back. */

/** Where nobody can answer (a script, a tool that sets up computers), a question would hold the program for ever. */
const ANSWER_WITHIN_MS = 60_000

/** The first line of the input, also when it ends without an end of line; null: there is none, or nobody typed one in this time. */
const lineWithin = (ms: number | null): Promise<string | null> => new Promise((done) => {
  const input = process.stdin
  let text = ''
  const take = (chunk: string): void => {
    text += chunk
    if (text.includes('\n')) end(text.slice(0, text.indexOf('\n')))
  }
  const over = (): void => end(text || null)
  const end = (line: string | null): void => {
    clearTimeout(waits)
    input.off('data', take).off('end', over).off('close', over).off('error', over).pause()
    done(line)
  }
  const waits = ms === null ? undefined : setTimeout(end, ms, null)
  input.setEncoding('utf8').on('data', take).on('end', over).on('close', over).on('error', over).resume()
})

/** Whether the person typed `word`. Says by itself that nothing was changed when not, and how a script says it when nobody was there to type. */
export async function saysWord(word: string, withinMs = ANSWER_WITHIN_MS): Promise<boolean> {
  process.stdout.write(`Type "${word}" to go on: `)
  const answer = await lineWithin(process.stdin.isTTY ? null : withinMs)
  if (answer?.trim().toLowerCase() === word) return true
  process.stdout.write(answer === null ? '\nNothing was changed, because nobody answered. A script says yes with: --yes\n' : 'Nothing was changed.\n')
  return false
}
