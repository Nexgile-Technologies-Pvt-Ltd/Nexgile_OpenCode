import { describe, expect, test } from 'bun:test'
import { seenBy } from '../seen.ts'

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute))
const went = (from: string, to: string, minute: number) => ({ from, to, at: at(minute) })
const said = (edges: Array<ReturnType<typeof went>>, branch: string, less?: number) => Object.fromEntries(seenBy(edges, branch, less).map((one) => [one.branch, (one.at.getTime() - at(0).getTime()) / 60_000]))

describe('what one branch has seen of the others', () => {
  test('a branch knows the one that it was made from up to then, and not the other way round', () => {
    expect(said([went('main', 'form', 1)], 'form')).toEqual({ main: 1 })
    expect(said([went('main', 'form', 1)], 'main')).toEqual({})
  })
  test('taking main into the own branch first says nothing about what main knows', () => {
    expect(said([went('main', 'form', 1), went('main', 'form', 5)], 'main')).toEqual({})
    expect(said([went('main', 'form', 1), went('form', 'main', 5), went('main', 'form', 9)], 'main')).toEqual({ form: 5 })
  })
  test('by way of a third branch it counts up to when that one saw it, and never less than before', () => {
    const edges = [went('main', 'form', 1), went('main', 'other', 2), went('form', 'other', 4), went('other', 'main', 8)]
    expect(said(edges, 'main')).toEqual({ other: 8, form: 4 })
    expect(said([...edges, went('form', 'main', 9), went('other', 'main', 10)], 'main')).toEqual({ other: 10, form: 9 })
    expect(said([went('main', 'form', 3), went('main', 'other', 6), went('other', 'form', 7)], 'form')).toEqual({ main: 6, other: 7 })
  })
  test('the last moments before count as not seen when somebody asks for that', () => {
    expect(said([went('form', 'main', 5)], 'main', 60_000)).toEqual({ form: 4 })
  })
})
