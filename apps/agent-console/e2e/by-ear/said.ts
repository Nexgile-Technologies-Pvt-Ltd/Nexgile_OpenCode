/** What Orca has said, from the file that `start-orca.py` writes. */
import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'

const FILE = process.env.BY_EAR_SAID!
/** Orca has nothing more to say when it says nothing for so long. The voice of the Console waits for less than half of it. */
const SILENCE_MS = 1000

/** All of it. The end of this list is the place from which a test listens. */
export const said = (): string[] =>
  readFileSync(FILE, 'utf8')
    .split('\n')
    .filter((line) => line.endsWith('}'))
    // an amount has a space in it at which no line breaks
    .map((line) => (JSON.parse(line) as { said: string }).said.replace(/\s+/g, ' '))
    .filter((sentence) => sentence !== '')

/** What it says after the first `from` sentences, as soon as it is silent. */
export async function saidSince(from: number): Promise<string[]> {
  for (let before = -1; ; ) {
    const now = said().length
    if (now === before) return said().slice(from)
    before = now
    await new Promise((done) => setTimeout(done, SILENCE_MS))
  }
}

/** How often it was heard. The voice of the Console says two sentences that come together in one go, and the second one is heard as well as the first. */
export const timesHeard = (all: readonly string[], wanted: RegExp): number =>
  all.reduce((times, sentence) => {
    const begins = wanted.source.startsWith('^') ? [0, ...[...sentence.matchAll(/(?<=[.!?…”]) /g)].map(({ index }) => index + 1)] : [0]
    return times + begins.filter((from) => wanted.test(sentence.slice(from))).length
  }, 0)

/** Opens a page and listens until Orca has read what it reads by itself. Without a word it is not listening, and a test would blame the page. */
export async function heardFirst<Opened extends { page: Page }>(open: () => Promise<Opened>): Promise<Opened & { from: number }> {
  // the window of the test before is still going. When it goes after the new one has come, Orca listens to none of them
  await saidSince(0)
  const before = said().length
  const opened = await open()
  // the keyboard of a new window is in the address bar of Chromium, and Orca says nothing then about what gets the focus in the page
  await opened.page.bringToFront()
  await expect.poll(() => said().length, { message: 'Orca reads the page', timeout: 20_000 }).toBeGreaterThan(before)
  await saidSince(0)
  return { ...opened, from: said().length }
}
