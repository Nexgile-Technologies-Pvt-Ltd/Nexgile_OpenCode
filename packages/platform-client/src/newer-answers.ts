/**
 * The answers of a platform-api that is newer than this client. A new optional field may ship at any time
 * (docs/cloud/rest-api.md, "Versioning and deprecation"), but the route schemas are strict objects, so that a field
 * nobody declared fails the tests. A page that was open during a deploy, and a desktop app that was not updated yet,
 * hold the schemas of before: for them a field they do not know is left out, and the rest of the answer is checked as
 * always.
 */
import type { z } from 'zod'

type Issue = z.core.$ZodIssue
type Path = readonly PropertyKey[]
interface UnknownField {
  path: Path
  key: string
}

/** Leaving a field out can let the checks after it speak up; an answer needs one round, or two. */
const ROUNDS = 5

/** The fields the schema does not know, when nothing else is wrong; null when something else is. */
function unknownFields(issues: readonly Issue[], at: Path = []): UnknownField[] | null {
  const found: UnknownField[] = []
  for (const issue of issues) {
    const path = [...at, ...issue.path]
    if (issue.code === 'unrecognized_keys') found.push(...issue.keys.map((key) => ({ path, key })))
    else if (issue.code === 'invalid_union') {
      // The member of the union that fits best is the one with the fewest unknown fields.
      const fitting = issue.errors.map((member) => (member.length > 0 ? unknownFields(member, path) : null)).filter((fields) => fields !== null)
      const best = fitting.sort((a, b) => a.length - b.length)[0]
      if (!best) return null
      found.push(...best)
    } else return null
  }
  return found
}

function leaveOut(json: unknown, { path, key }: UnknownField): boolean {
  let holder = json
  for (const step of path) holder = holder !== null && typeof holder === 'object' ? (holder as Record<PropertyKey, unknown>)[step] : undefined
  return holder !== null && typeof holder === 'object' && Object.hasOwn(holder, key) && Reflect.deleteProperty(holder, key)
}

/** Checks `json` once the fields that the schema does not know are taken out of it, and says which those were (`a.b.c`). */
export function parseNewer<S extends z.ZodType>(schema: S, json: unknown): { result: z.ZodSafeParseResult<z.output<S>>; leftOut: string[] } {
  const leftOut: string[] = []
  let result = schema.safeParse(json)
  for (let round = 0; !result.success && round < ROUNDS; round++) {
    const fields = unknownFields(result.error.issues)
    if (!fields?.length || !fields.every((field) => leaveOut(json, field))) break
    leftOut.push(...fields.map(({ path, key }) => [...path, key].join('.')))
    result = schema.safeParse(json)
  }
  return { result, leftOut }
}

/** Checks a parsed JSON answer; fields the schema does not know are taken out of `json` first. */
export const parseAnswer = <S extends z.ZodType>(schema: S, json: unknown): z.ZodSafeParseResult<z.output<S>> => parseNewer(schema, json).result
