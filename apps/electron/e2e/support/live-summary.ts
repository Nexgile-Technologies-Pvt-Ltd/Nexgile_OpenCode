/**
 * The live acceptance run's summary (ART-62, #304): per case, how many repeats ran and passed,
 * and the reasons of those that did not, from the lines of `results.jsonl`.
 */
export interface LiveCaseSummary {
  runs: number
  passed: number
  failed: Array<{ repeat?: number; why: string }>
}

export function summarizeLiveRuns(lines: Array<Record<string, any>>): Record<string, LiveCaseSummary> {
  const out: Record<string, LiveCaseSummary> = {}
  for (const line of lines) {
    if (typeof line.case !== 'string' || typeof line.pass !== 'boolean') continue
    const entry = (out[line.case] ??= { runs: 0, passed: 0, failed: [] })
    entry.runs++
    if (line.pass) {
      entry.passed++
      continue
    }
    entry.failed.push({ ...(typeof line.repeat === 'number' ? { repeat: line.repeat } : {}), why: whyFailed(line) })
  }
  return out
}

function whyFailed(line: Record<string, any>): string {
  if (line.verdict === 'no artifact') {
    const last = Array.isArray(line.transcript) ? line.transcript.at(-1) : undefined
    if (last?.role === 'error') return `no artifact: the turn ended on an error (${last.errorCode ?? last.text})`
    return `no artifact${Array.isArray(line.calls) && line.calls.length ? `; calls: ${line.calls.join(', ')}` : '; no tool call'}`
  }
  const reasons: string[] = []
  if (line.typeOk === false) reasons.push(`type ${line.type}`)
  if (Array.isArray(line.missing) && line.missing.length) reasons.push(`facts missing: ${line.missing.join(', ')}`)
  if (Array.isArray(line.stateCards) && line.stateCards.length) reasons.push(`error state: ${line.stateCards.join(', ')}`)
  if (line.invalid) reasons.push('drawn as invalid')
  if (Array.isArray(line.exports) && line.exports.some((e: { ok?: boolean }) => !e.ok)) reasons.push('an export failed')
  if (Array.isArray(line.pageErrors) && line.pageErrors.length) reasons.push('page errors')
  if (line.interaction && line.interaction.ok === false) reasons.push(`interaction: ${line.interaction.did}`)
  if (Array.isArray(line.appErrors) && line.appErrors.length) reasons.push('the app stopped with an error')
  if (Array.isArray(line.network?.fromFrames) && line.network.fromFrames.length) reasons.push(`requests from the artifact frame: ${line.network.fromFrames.length}`)
  if (line.artifacts?.length && line.case?.startsWith('format:')) reasons.push(`artifact instead: ${line.artifacts.map((a: { type: string }) => a.type).join(', ')}`)
  if (line.usedTool === false && line.madeFile === false) reasons.push('no file made with the tool')
  return reasons.join('; ') || 'failed'
}
