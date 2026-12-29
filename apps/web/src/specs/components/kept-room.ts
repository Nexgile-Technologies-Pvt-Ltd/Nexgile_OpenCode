/**
 * What stands under a part that is still read stays where it is when the answer comes, so that nobody presses something else than
 * what they pointed at.
 *
 * - {@link useKeptRoom}: the part takes as much room while it is read as it took the last time, in this browser and in a window of
 *   this width.
 *   The first time nothing is known, and it takes what its placeholder takes.
 * - {@link useSettled}: a list whose lines grow with a second answer waits a moment for it, and not longer.
 *
 * Kept are sizes only, under the name of the part and the id of its project (`localStorage`). A browser that refuses to keep them
 * loses nothing else.
 */
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

export const ROOMS_KEY = 'nexgile.specs.rooms'
/** The parts used last; the others start over. */
const KEPT = 100
/** In a window of another width the lines break elsewhere, and the size says nothing. */
const SAME_WIDTH = 24
/** Somebody who changes the size of the window writes once, not at each step. */
const WRITE_AFTER_MS = 300

/** Before the page is painted; a server that draws has neither. */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

type RoomStorage = Pick<Storage, 'getItem' | 'setItem'>
type Room = readonly [name: string, width: number, height: number]

function safeStorage(): RoomStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); sizes only
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

const isRoom = (value: unknown): value is Room =>
  Array.isArray(value) && value.length === 3 && typeof value[0] === 'string' && [value[1], value[2]].every((size) => typeof size === 'number' && Number.isFinite(size) && size > 0)

function readRooms(storage: RoomStorage | null): Room[] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(ROOMS_KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter(isRoom) : []
  } catch {
    return []
  }
}

/** How high the part was the last time in a window of about this width; null when that is not known. */
export function roomOf(name: string, width: number, storage: RoomStorage | null = safeStorage()): number | null {
  const kept = readRooms(storage).find((room) => room[0] === name)
  return kept && Math.abs(kept[1] - width) <= SAME_WIDTH ? kept[2] : null
}

/** A part without a height had nothing to say: the next time it gets no room either. */
export function keepRoom(name: string, width: number, height: number, storage: RoomStorage | null = safeStorage()): void {
  const room: Room = [name, Math.round(width), Math.round(height)]
  const rooms = readRooms(storage)
  const others = rooms.filter((one) => one[0] !== name)
  const last = rooms.at(-1)
  if (isRoom(room) ? last && room.every((value, i) => value === last[i]) : others.length === rooms.length) return
  try {
    storage?.setItem(ROOMS_KEY, JSON.stringify([...others, ...(isRoom(room) ? [room] : [])].slice(-KEPT)))
  } catch {
    // Full or refused: the part takes what its placeholder takes
  }
}

/** `name`: the part, with its project; null where nothing is kept. `hasSome`: it shows a first answer already, of which nothing may be cut off. */
export function useKeptRoom(box: RefObject<HTMLElement | null>, name: string | null, isReading: boolean, hasSome = false): void {
  useBeforePaint(() => {
    const element = box.current
    if (name === null) return
    if (!element) {
      if (!isReading) keepRoom(name, 0, 0)
      return
    }
    if (isReading) {
      const height = roomOf(name, window.innerWidth)
      if (height === null) return
      // not more either: the lines of a placeholder may be higher than what comes
      Object.assign(element.style, hasSome ? { minHeight: `${height}px` } : { height: `${height}px`, overflow: 'clip' })
      element.setAttribute('data-kept-room', '')
      return () => {
        Object.assign(element.style, { height: '', minHeight: '', overflow: '' })
        element.removeAttribute('data-kept-room')
      }
    }
    if (typeof ResizeObserver === 'undefined') return
    let size: [width: number, height: number] | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    // nobody tells about a part that is empty from the start
    if (element.offsetHeight === 0) keepRoom(name, 0, 0)
    const write = () => {
      clearTimeout(timer)
      if (size) keepRoom(name, ...size)
      size = null
    }
    const observer = new ResizeObserver(() => {
      size = [window.innerWidth, element.offsetHeight]
      clearTimeout(timer)
      timer = setTimeout(write, WRITE_AFTER_MS)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      write()
    }
  }, [box, name, isReading, hasSome])
}

/** Whether what a part waits for is there, or it waited long enough since it `couldShow`. Once true it stays true. */
export function useSettled(isThere: boolean, couldShow: boolean, longestMs = 1000): boolean {
  const [isOver, setOver] = useState(false)
  const isDone = isOver || (couldShow && isThere)
  useEffect(() => {
    if (isOver || !couldShow) return
    const timer = setTimeout(() => setOver(true), isThere ? 0 : longestMs)
    return () => clearTimeout(timer)
  }, [isThere, isOver, couldShow, longestMs])
  return isDone
}
