/**
 * Lists, Planner and To Do keep a day as a moment: midnight where somebody was, told in UTC, which can be the day before. So a day is written as a
 * moment that lies within it nearly everywhere, as Planner does it too, and read the other way round.
 */
import { timeOf } from './common.ts'

export const HOUR = 60 * 60_000
/** So far in front of UTC is a place whose midnight still counts for the right day: UTC+13. Behind it, it goes to UTC-10. */
const AHEAD = 13 * HOUR

/** The day of a moment that stands for a whole one. */
export const dayIn = (text: string): string => new Date(Date.parse(timeOf(text)) + AHEAD).toISOString().slice(0, 10)
/** A moment that is within this day everywhere between UTC-10 and UTC+13. */
export const middayOf = (day: string): string => `${day}T10:00:00Z`
/** The first moment that belongs to this day for `dayIn`. */
export const beginOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) - AHEAD
