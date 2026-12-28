/** A try that goes on from an earlier one keeps what that one had kept until there (#2084). */
import { addWritten } from '@nexgile/agent-spec/expr'
import type { Json } from '../contracts/index.ts'
import { type AreaTx, changeKept, copyKeptEntries, holdKept, type KeptOfTry, listKeptOfTry } from '../store/index.ts'
import { isSameKept } from './change.ts'
import { newKeptId } from './kept.ts'

/** A step of a run, as the history of a value has it. */
type By = KeptOfTry['puts'][number]
/** What a try has taken over from the one before it. No step has such a name. */
const TAKEN = '@from'

/** The id of the step that made this request: `count` of `count/3 0f3a…`. */
export const stepOfRequest = (requestKey: string): string => /^[^/ ]*/.exec(requestKey)![0]

/**
 * `whoseOf` says whether the steps before the chosen one did a change. What the others did is done now, so it is taken back: what was counted
 * goes off again, what came into a list goes out, and a value that nobody wrote over since then is the one of before. An entry that somebody
 * took out of a long list stays out, because nobody knows it any more.
 */
export async function takeKeptOver(tx: AreaTx, { from, to, runId, at }: { from: string; to: string; runId: string; at: Date }, whoseOf: () => Promise<(by: By) => boolean>): Promise<void> {
  const there = await listKeptOfTry(tx, from)
  // the program was stopped after this was done
  if (there.length === 0 || (await listKeptOfTry(tx, to)).length > 0) return
  const isBefore = await whoseOf()
  const stays = (by: By) => by.requestKey.startsWith(TAKEN) || isBefore(by)
  for (const [index, row] of there.entries()) {
    const value = valueWithout(row, stays)
    if (value === null && row.puts.length === 0) continue
    const by = { runId, requestKey: `${TAKEN} ${index}` }
    const mine = (await holdKept(tx, { ...row, keys: [row.key], tryCase: to }, { id: newKeptId(), at, until: row.until }))!
    if (value === null) await copyKeptEntries(tx, { from: row.id, to: mine.id, without: row.puts.filter((put) => !stays(put)), by })
    else await changeKept(tx, mine, { does: 'set', value, before: null, after: value, by, at, until: row.until })
  }
}

function valueWithout({ value: now, changes }: KeptOfTry, stays: (by: By) => boolean): Json {
  let value = now
  let isNewest = true
  for (const change of changes) {
    const { does, before, after, wasThere } = change
    if (stays(change)) isNewest = false
    else if (isNewest && wasThere === null) value = before
    else if (does === 'add') value = lessOf(value, before, after)
    else if (does === 'put' && !wasThere) value = ((value ?? []) as Json[]).filter((one) => !isSameKept(one, after))
    else if (does === 'forget' && wasThere && before !== null) value = [...((value ?? []) as Json[]), before]
  }
  return value
}

/** Without what this step had added, whatever came after it. */
function lessOf(value: Json, before: Json, after: Json): Json {
  const added = String(after)
  const sum = addWritten(addWritten(String(value ?? 0), String(before ?? 0)) ?? '', added.startsWith('-') ? added.slice(1) : `-${added}`)
  return sum === null ? value : typeof after === 'number' ? Number(sum) : sum
}
