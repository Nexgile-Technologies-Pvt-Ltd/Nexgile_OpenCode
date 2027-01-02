/** The calls that a system takes in a day are there for the whole company: what counts those of the Runtime, and where a system says how many everybody has used. */

/** What leaves for a system, and who wants it. */
export interface DayCall {
  areaId: string
  connection: string
  /** Null: no run asks, such as for the documents of a knowledge base. */
  runId: string | null
  /** It always goes: a look whether something happened that has begun already, and what a person tries with a button. */
  isNeeded: boolean
}

/** What the settings of the connection say. */
export interface DayShare {
  /** So many calls in a day at most. Null: no such limit. */
  perDay: number | null
  /** So many of a hundred calls of the whole company stay for the others. Null: the system does not say how many are used. */
  keptForOthers: number | null
}

/** So many calls of so many, by everybody in the company. */
export interface DayUse {
  used: number
  all: number
}

export interface DayBook {
  /** Counts a call that is about to leave. Rejects with a `CallFailure` when there is none left for the Runtime: then nothing was asked. */
  begin(call: DayCall, share: DayShare): Promise<void>
  /** The system has said how many calls everybody has used, and how many there are. */
  said(call: Pick<DayCall, 'areaId' | 'connection'>, use: DayUse): void
}

/** Where a system says it, in the headers of each answer: in one of them, as `api-usage=10018/100000`, or how many there are in one and how many are left in another. */
export type SaysDay = { header: string; name: string } | { all: string; left: string }

/** What Salesforce says with each answer: `sforce-limit-info: api-usage=10018/100000`. https://developer.salesforce.com/docs/platform/api-rest/guide/headers-api-usage.html */
export const SALESFORCE_SAYS: SaysDay = { header: 'sforce-limit-info', name: 'api-usage' }

const WHOLE = /^\d{1,15}$/

/** Null: this answer does not say it. Some say it only for some ways to sign in. */
export function usedOfDay(says: SaysDay, headers: Headers): DayUse | null {
  if ('header' in says) {
    for (const part of (headers.get(says.header) ?? '').split(/[;,]/)) {
      const [, name, used, all] = /^\s*([\w-]+)=(\d{1,15})\/(\d{1,15})\s*$/.exec(part) ?? []
      if (name === says.name && Number(all) > 0) return { used: Number(used), all: Number(all) }
    }
    return null
  }
  const [all, left] = [headers.get(says.all)?.trim() ?? '', headers.get(says.left)?.trim() ?? '']
  return WHOLE.test(all) && WHOLE.test(left) && Number(all) > 0 ? { used: Math.max(0, Number(all) - Number(left)), all: Number(all) } : null
}
