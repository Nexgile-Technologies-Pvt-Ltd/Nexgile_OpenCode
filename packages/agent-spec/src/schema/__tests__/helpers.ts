import { expect } from 'bun:test'
import type { z } from 'zod'
import { pathText, readPart, type Problem } from '../index.ts'

/** The problems of a value as `place: sentence`, and an empty list for a valid one. */
export function problemsOf(schema: z.ZodType, value: unknown): Problem[] {
  const result = readPart(schema, value)
  return result.ok ? [] : result.problems
}

export function places(schema: z.ZodType, value: unknown): string[] {
  return problemsOf(schema, value).map((problem) => `${pathText(problem.path)} ${problem.code}`)
}

/** Expects that a value is valid and comes back as it was. */
export function valid(schema: z.ZodType, value: unknown): void {
  const before = JSON.stringify(value)
  const result = readPart(schema, value)
  expect(result.ok ? [] : result.problems).toEqual([])
  expect(JSON.stringify(result.ok ? result.value : null)).toBe(before)
}

/** Expects exactly one problem, at this place, and gives its sentence. */
export function onlyProblem(schema: z.ZodType, value: unknown, place: string): string {
  const problems = problemsOf(schema, value)
  expect(problems.map((problem) => pathText(problem.path))).toEqual([place])
  return problems[0]!.message
}

export function without<T extends object>(value: T, ...fields: (keyof T)[]): Partial<T> {
  const copy: Partial<T> = { ...value }
  for (const field of fields) delete copy[field]
  return copy
}
