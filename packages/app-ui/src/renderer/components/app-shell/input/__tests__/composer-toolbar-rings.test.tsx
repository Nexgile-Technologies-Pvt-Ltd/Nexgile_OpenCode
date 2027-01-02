/**
 * The chips below a message box stand in groups that cut off what reaches out of them, so that a long folder name gives way. The line of the
 * focus reaches out of its chip by 4 pixels: a group without that much room cut it off on all four sides, and nothing said on which chip the
 * keyboard stood.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ComposerCard } from '../ComposerCard'

const source = await Bun.file(new URL('../FreeFormInput.tsx', import.meta.url)).text()
const zone = await Bun.file(new URL('../ChatInputZone.tsx', import.meta.url)).text()
const clips = (classes: string) => /(?<![:\w-])overflow-hidden/.test(classes)
const hasRoom = (classes: string) => /(?<![:\w-])p-1(?!\S)/.test(classes) && /(?<![:\w])-m-1(?!\S)/.test(classes)

describe('the line of the focus around a chip below the message box', () => {
  test('both groups of a box of its own leave room for it', () => {
    const html = renderToStaticMarkup(<ComposerCard toolbarStart={<button>Folder</button>} toolbarEnd={<button>Model</button>}>words</ComposerCard>)
    const groups = [...html.matchAll(/class="([^"]*)"><button/g)].map(([, classes]) => classes!)
    expect(groups).toHaveLength(2)
    for (const classes of groups) expect({ classes, clips: clips(classes), hasRoom: hasRoom(classes) }).toEqual({ classes, clips: true, hasRoom: true })
  })

  test('both groups of the chat leave room for it', () => {
    const groups = [...source.matchAll(/"([^"\n]*\bshrink(?:-\[10\])? [^"\n]*overflow-hidden[^"\n]*)"/g)].map(([, classes]) => classes!)
    expect(groups).toHaveLength(2)
    for (const classes of groups) expect({ classes, hasRoom: hasRoom(classes) }).toEqual({ classes, hasRoom: true })
  })

  test('the box of the chat, which cuts off what is below its row, leaves room there; the row stays 10 pixels above the end of the window', () => {
    expect(source).toContain('detachedToolbar ? cn(COMPOSER_TOOLBAR_ROW, "pb-1")')
    expect(zone).toContain("inputProps.structuredInput ? 'pb-2.5' : 'pb-1.5'")
  })
})
