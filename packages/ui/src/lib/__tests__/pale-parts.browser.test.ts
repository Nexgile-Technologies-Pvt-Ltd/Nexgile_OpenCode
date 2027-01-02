/**
 * What `palePartsOf` (../pale-parts.ts) finds on a page of its own, in Chromium: each thing without words that is too pale, and nothing where a page does right.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import { palePartsOf } from '../pale-parts'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[pale-parts.browser.test] skipped: Chromium is not installed (${browser})`)

const STYLE = `body { background: #fff; margin: 20px } input, select, textarea { background: #fff; border: 1px solid #767676 } :focus-visible { outline: 2px solid #1a73e8 } button { background: none; border: 0 }
  .pale { border-color: #ddd } .own { appearance: none; width: 16px; height: 16px } .faint:focus-visible { outline: 2px solid #e4ecf7 }`
const sign = (color: string) => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M2 2L14 14" stroke="${color}" stroke-width="2"/></svg>`
const bar = (color: string, line = '0') => `<div style="height: 6px; width: 200px; background: #e5e5e5"><i style="display: block; height: 100%; width: 60%; box-sizing: border-box; border: ${line}; background: ${color}"></i></div>`
const dot = (color: string, more = 'aria-hidden="true"') => `<span ${more} style="display: inline-block; width: 8px; height: 8px; background: ${color}"></span>`
const arrow = (color: string) => `<svg width="90" height="20"><text x="0" y="9">Calls</text><path d="M0 12h90" fill="none" stroke="${color}" marker-end="url(#head)"/></svg>`

describe.skipIf(typeof browser === 'string')('what is too pale without words', () => {
  let page: Page | null = null
  afterAll(() => (browser as Browser).close())
  const found = async (body: string, stops = 0): Promise<string[]> => {
    page ??= await (browser as Browser).newPage()
    await page.setContent(`<!doctype html><style>${STYLE}</style><main>${body}</main>`)
    return palePartsOf(page, { stops })
  }

  test.each([
    ['a field whose edge is hardly there', '<input class="pale" aria-label="Name">', 'the edge of a field is too pale (1.4 on #ffffff): input "Name" (.pale)'],
    ['a field in a box whose edge is hardly there', '<div style="border: 1px solid #ddd"><input style="border: 0" aria-label="Name"></div>', 'the edge of a field is too pale (1.4 on #ffffff): input "Name" (.)'],
    ['a box to tick that the page draws', '<input type="checkbox" class="own pale" aria-label="Yes">', 'a box to tick or a switch is too pale (1.4 on #ffffff): input "Yes" (.own.pale)'],
    ['a switch', '<button role="switch" aria-checked="false" aria-label="On" style="width: 30px; height: 16px; background: #e5e5e5"><span style="display: block; width: 12px; height: 12px; background: #fff"></span></button>', ['a box to tick or a switch is too pale (1.3 on #ffffff): button "On" (.)', 'a bar is too pale (1.3 on #e5e5e5): span "" (.)']],
    ['the sign on a button without words', `<button aria-label="Close">${sign('#bbb')}</button>`, 'the sign of a button is too pale (1.9 on #ffffff): button "Close" (.)'],
    ['a sign that something above makes paler', `<button aria-label="Close" style="opacity: 0.4">${sign('#555')}</button>`, 'the sign of a button is too pale (1.9 on #ffffff): button "Close" (.)'],
    ['how far a bar is filled', `${bar('#9dd')}`, 'a bar is too pale (1.2 on #e5e5e5): i "" (.)'],
    ['how far a bar is filled, with a pale line around it', `${bar('#9dd', '1px solid #9dd')}`, 'a bar is too pale (1.2 on #e5e5e5): i "" (.)'],
    ['the thumb of a switch', '<button role="switch" aria-checked="false" aria-label="On" style="width: 36px; height: 20px; padding: 2px; border: 1px solid #767676; border-radius: 9px; background: #e5e5e5"><span style="display: block; width: 14px; height: 14px; background: #fff"></span></button>', 'a bar is too pale (1.3 on #e5e5e5): span "" (.)'],
    ['a dot whose words can only be heard', `<p><span title="Unread">${dot('#9dd')}<span style="position: absolute; width: 1px; height: 1px; overflow: hidden">Unread</span></span> Ada</p>`, 'a dot is too pale (1.5 on #ffffff): span "Unread" (.)'],
    ['a dot with a name', `<p>${dot('#9dd', 'role="img" aria-label="New"')} Ada</p>`, 'a sign is too pale (1.5 on #ffffff): span "New" (.)'],
    ['a small chart', `<svg role="img" aria-label="Opened" width="90" height="20" fill="none"><polyline points="0,9 90,2" stroke="#ccc"/></svg>`, 'a sign is too pale (1.6 on #ffffff): svg "Opened" (.)'],
    ['an arrow', `${arrow('#ccc')}`, 'an arrow is too pale (1.6 on #ffffff): path "" (.)'],
  ])('%s is told', async (_, body, said) => {
    expect(await found(body)).toEqual([said].flat())
  })

  test('a list to choose from is found by what is chosen; one where nothing is chosen yet needs its edge', async () => {
    const list = (chosen: string) => `<select class="pale" aria-label="Status"><option value="">${chosen}</option><option>Done</option></select>`
    expect(await found(list('Any'))).toEqual([])
    expect(await found(list(''))).toEqual([expect.stringContaining('select "Status" (.pale)')])
  })

  test('a cell that can be changed where it stands is found by what is in it; an empty one is not', async () => {
    const cell = (value: string) => `<input style="border-color: transparent" aria-label="Labels" data-cell-edit="labels" value="${value}">`
    expect(await found(cell('checkout'))).toEqual([])
    expect(await found(cell(''))).toEqual(['the edge of a field is too pale (1.0 on #ffffff): input "Labels" (.)'])
    // the browser writes how a day is typed
    expect(await found('<input type="date" style="border-color: transparent" aria-label="Due date" data-cell-edit="dueDate">')).toEqual([])
  })

  test('a box to tick that is a sign has the edge of that sign, also while the mouse makes its ground darker', async () => {
    const tick = (color: string, ground = 'none') => `<button role="checkbox" aria-checked="false" aria-label="Done" style="background: ${ground}">${sign(color)}</button>`
    expect(await found(tick('#555') + tick('#555', '#eee'))).toEqual([])
    expect(await found(tick('#bbb', '#eee'))).toContain('a box to tick or a switch is too pale (1.7 on #ffffff): button "Done" (.)')
  })

  test('a button that lies over a drawing may bring its sign with the mouse; alone it would not be seen at all', async () => {
    const over = (drawing: string) => `<div style="position: relative; width: 200px; height: 90px">${drawing}<button aria-label="Show it large" style="position: absolute; inset: 0"><span style="opacity: 0">${sign('#555')}</span></button></div>`
    expect(await found(over(`<span>${sign('#555')}</span>`))).toEqual([])
    expect(await found(over('<span></span>'))).toEqual(['the sign of a button is too pale (1.0 on #ffffff): button "Show it large" (.)'])
  })

  test('a line that the box around cuts off on all sides is not there', async () => {
    const inBox = (style: string, link = '') => `<div style="overflow: hidden; width: 300px; ${style}"><a href="#" style="display: block; height: 40px; outline-offset: 2px; ${link}">Plan</a></div>`
    expect(await found(inBox(''), 1)).toEqual(['the line of the focus is too pale (1.0 on #ffffff): a "Plan" (.)'])
    // one side is enough, and so are a line that is inside and a box around that has the line itself
    expect(await found(inBox('padding-bottom: 6px'), 1)).toEqual([])
    expect(await found(inBox('', 'outline-offset: -2px'), 1)).toEqual([])
    expect(await found(`<style>div:has(> :focus-visible) { outline: 2px solid #1a73e8 }</style>${inBox('')}`, 1)).toEqual([])
    // what has a place of its own is not in the box, which has none
    expect(await found(inBox('', 'position: absolute; width: 300px'), 1)).toEqual([])
  })

  test('the buttons that the browser puts into a film have a line of its own', async () => {
    const film = readFileSync(new URL('../../../../../apps/web/e2e/specs/fixtures/clip-vp9.mp4', import.meta.url)).toString('base64')
    expect(await found(`<div style="padding: 9px"><video controls muted aria-label="Film" src="data:video/mp4;base64,${film}"></video></div>`, 6)).toEqual([])
  })

  test('the edge of a message is the one of its card, which is further out', async () => {
    const message = (edge: string) => `<div data-message-box style="border: 1px solid ${edge}"><div><div><div><div><textarea aria-label="Message" style="border: 0; outline: none"></textarea></div></div></div></div></div>`
    expect(await found(message('#767676'))).toEqual([])
    expect(await found(message('#ddd'))).toEqual(['the edge of a field is too pale (1.4 on #ffffff): textarea "Message" (.)'])
  })

  test('what is chosen is told from what is not by more than a pale ground and words of the same strength', async () => {
    const tabs = (chosen: string, sign = '') => `<div role="tablist"><button role="tab" aria-selected="true" class="on" style="${chosen}">Map${sign}</button><button role="tab" aria-selected="false" style="color: #444">List</button></div>`
    const chosen = async (body: string) => {
      await found(body)
      return palePartsOf(page!, { chosen: true })
    }
    expect(await chosen(tabs('background: #e0f2f0; color: #00665e'))).toEqual(['what says that it is chosen is too pale (1.4 on #ffffff): button "Map" (.on)'])
    expect(await chosen(tabs('background: #e0f2f0; color: #444; border: 1px solid #b6d8d5'))).toEqual(['what says that it is chosen is too pale (1.2 on #ffffff): button "Map" (.on)'])
    for (const right of ['font-weight: 600; color: #444', 'color: #444; box-shadow: inset 0 -2px #00857a', 'color: #444; border: 1px solid #00857a', 'background: #00665e; color: #fff', 'color: #444; text-decoration: underline']) expect(await chosen(tabs(right))).toEqual([])
    expect(await chosen(tabs('color: #444', sign('#444')))).toEqual([])
    // one alone, and the one in a list to choose from
    expect(await chosen('<button aria-pressed="true" style="background: #eee">Bold</button><ul role="listbox"><li role="option" aria-selected="true">A</li><li role="option" aria-selected="false">B</li></ul>')).toEqual([])
    // the row draws the line, and a link says which page is open
    expect(await chosen('<ul><li style="border-left: 3px solid #00857a"><a href="#a" aria-current="page">A</a></li><li style="border-left: 3px solid transparent"><a href="#b">B</a></li></ul>')).toEqual([])
    expect(await chosen('<ul><li style="background: #eee"><a href="#a" aria-current="page">A</a></li><li><a href="#b">B</a></li></ul>')).toEqual(['what says that it is chosen is too pale (1.2 on #eeeeee): a "A" (.)'])
    // a row that is selected has its tick
    const rows = (tick: string) => `<div role="grid"><div role="row" aria-selected="true" style="background: #e2f1f1"><input type="checkbox" aria-label="A" ${tick}> A</div><div role="row" aria-selected="false"><input type="checkbox" aria-label="B"> B</div></div>`
    expect(await chosen(rows('checked'))).toEqual([])
    expect(await chosen(rows(''))).toHaveLength(1)
    // a part of a drawing has its line in the drawing
    const boxes = (line: string) => `<svg width="200" height="60"><g role="button" aria-current="true" aria-label="A"><rect x="5" y="5" width="60" height="40" fill="#fff" ${line}/></g><g role="button" aria-label="B"><rect x="90" y="5" width="60" height="40" fill="#fff" stroke="#777"/></g></svg>`
    expect(await chosen(boxes('stroke="#00857a" stroke-width="2.5"'))).toEqual([])
    expect(await chosen(boxes('stroke="#777"'))).toHaveLength(1)
  })

  test('the line of the focus is told when somebody comes to it with Tab', async () => {
    expect(await found('<button>One</button><button class="faint">Two</button>', 3)).toEqual(['the line of the focus is too pale (1.2 on #ffffff): button "Two" (.faint)'])
  })

  test('a button that was pressed with the mouse has no line, also when the next stop of Tab is in the bars of the browser', async () => {
    // as in Firefox after the last stop of a page: the page hears nothing of the key
    await found('<button class="faint">Checks</button>')
    await page!.click('button')
    expect(await palePartsOf({ evaluate: page!.evaluate.bind(page), keyboard: { press: async () => {} } }, { stops: 2 })).toEqual([])
    await page!.mouse.move(0, 0)
  })

  test('the name of a page that has just arrived, and the box of a menu that has just opened, need no line: nothing there can be pressed', async () => {
    const bare = '<style>:focus-visible { outline: none }</style>', goes = '<script>document.querySelector("[tabindex]").focus(); document.onkeydown = (event) => event.preventDefault()</script>'
    expect(await found(`${bare}<h1 tabindex="-1">Good afternoon</h1>${goes}`, 1)).toEqual([])
    expect(await found(`${bare}<div role="dialog" tabindex="-1" aria-label="More"><div role="menuitem">Copy link</div></div>${goes}`, 1)).toEqual([])
    expect(await found(`${bare}<button tabindex="0">Copy link</button>${goes}`, 1)).toEqual(['the line of the focus is too pale (1.0 on #ffffff): button "Copy link" (.)'])
  })

  test('a field may have its line below, and a line that is always below a tab is none of the focus', async () => {
    const below = (color: string) => `<style>.below:focus-visible { outline: none; box-shadow: inset 0 -2px ${color} }</style><textarea class="below" aria-label="Idea"></textarea>`
    expect(await found(below('#1a73e8'), 1)).toEqual([])
    expect(await found(below('#ddd'), 1)).toEqual(['the line of the focus is too pale (1.4 on #ffffff): textarea "Idea" (.below)'])
    expect(await found('<style>.tab:focus-visible { outline: none } .tab { box-shadow: inset 0 -2px #1a73e8 }</style><button class="tab">Plan</button>', 1)).toEqual(['the line of the focus is too pale (1.0 on #ffffff): button "Plan" (.tab)'])
  })

  test('a line of the focus that grows is looked at when it is there, one with a gap is its outer ring, and the edge between two parts may show it with a line that stands in it', async () => {
    const edge = (color: string) => `<style>.edge { position: relative; width: 9px; height: 40px } .edge:focus-visible { outline: none } .edge::after { content: ""; position: absolute; inset: 0 3px } .edge:focus-visible::after { background: ${color} }</style><div role="separator" tabindex="0" aria-label="Width" class="edge"></div>`
    expect(await found('<button style="transition: outline-color 400ms; outline: 2px solid transparent" class="grows">One</button><style>.grows:focus-visible { outline-color: #1a73e8 !important }</style>', 1)).toEqual([])
    const gap = (color: string) => `<style>.gap:focus-visible { outline: none; box-shadow: #fff 0 0 0 2px, ${color} 0 0 0 4px }</style><button class="gap">One</button>`
    expect(await found(gap('#1a73e8'), 1)).toEqual([])
    expect(await found(gap('#ddd'), 1)).toEqual(['the line of the focus is too pale (1.4 on #ffffff): button "One" (.gap)'])
    expect(await found('<style>.dot:focus-visible { outline: none } .dot::before { content: ""; display: block; width: 9px; height: 9px } .dot:focus-visible::before { box-shadow: 0 0 0 2px #1a73e8 }</style><button class="dot" aria-label="Note"></button>', 1)).toEqual([])
    expect(await found(edge('#1a73e8'), 1)).toEqual([])
    expect(await found(edge('#ddd'), 1)).toEqual(['the line of the focus is too pale (1.4 on #ffffff): div "Width" (.edge)'])
    const lineInIt = (color: string) => `<style>.edge { width: 9px; height: 40px; outline: none } .edge b { display: block; width: 2px; height: 40px; background: ${color}; opacity: 0 } .edge:focus-visible .shown { opacity: 1 }</style><div role="separator" tabindex="0" aria-label="Width" class="edge"><b></b><b class="shown"></b></div>`
    expect(await found(lineInIt('#1a73e8'), 1)).toEqual([])
    expect(await found(lineInIt('#ddd'), 1)).toEqual(['the line of the focus is too pale (1.4 on #ffffff): div "Width" (.edge)'])
    expect(await found(lineInIt('#1a73e8').replace(' class="shown"', ''), 1)).toEqual(['the line of the focus is too pale (1.0 on #ffffff): div "Width" (.edge)'])
  })

  test('a button that lies over its whole card has its line around the card, however deep it stands in it', async () => {
    const card = (line: string, over = 'position: absolute; inset: 0') => `<style>.card { position: relative; width: 200px; height: 80px } .over:focus-visible { outline: none } .over::after { content: ""; ${over} } .card:has(:focus-visible) { box-shadow: 0 0 0 2px ${line} }</style>
      <div class="card"><div><div><h2><button class="over">Agreed</button></h2></div></div></div>`
    expect(await found(card('#1a73e8'), 1)).toEqual([])
    expect(await found(card('#ddd'), 1)).toEqual(['the line of the focus is too pale (1.4 on #ffffff): button "Agreed" (.over)'])
    // one that is small in its card shows its own line
    expect(await found(card('#1a73e8', 'display: inline'), 1)).toEqual(['the line of the focus is too pale (1.0 on #ffffff): button "Agreed" (.over)'])
  })

  test('a part of a drawing has its words and its line in the drawing, and a part that changes its colours after the page is looked at once more', async () => {
    const drawing = (line: string) => `<style>.part:focus-visible { outline: none } .part:focus-visible rect { stroke: ${line}; stroke-width: 3 }</style><svg width="90" height="30"><g class="part" role="button" tabindex="0" aria-label="Basket"><rect width="80" height="20" fill="#eee"/><text x="4" y="14">Basket</text></g></svg>`
    expect(await found(drawing('#1a73e8'), 1)).toEqual([])
    expect(await found(drawing('#ddd'), 1)).toEqual([expect.stringContaining('the line of the focus is too pale')])
    // the sign on a button has a line too, and it says nothing of the focus
    expect(await found(`<style>.plain:focus-visible { outline: none }</style><button class="plain" aria-label="Close">${sign('#555')}</button>`, 1)).toEqual(['the line of the focus is too pale (1.0 on #ffffff): button "Close" (.plain)'])
    expect(await found(`<button aria-label="Close" id="late">${sign('#ddd')}</button><script>setTimeout(() => document.querySelector('#late path').setAttribute('stroke', '#333'), 120)</script>`)).toEqual([])
  })

  test('in a menu the arrow keys go, and under a field the list names the entry: the one on which somebody stands needs its line too', async () => {
    const menu = (here: string) => `<style>[role^="menu"]:focus-visible { outline: none } [role="menuitem"]:focus { background: #eef4f4; ${here} }</style>
      <div role="menu" tabindex="-1" id="menu"><div role="menuitem" tabindex="-1">Copy link</div><div role="menuitem" tabindex="-1">Archive</div></div>
      <script>const all = [...document.querySelectorAll('[role="menuitem"]')]; menu.onkeydown = (event) => { if (event.key === 'ArrowDown') all[(all.indexOf(document.activeElement) + 1) % all.length].focus(); if (event.key === 'Tab') event.preventDefault() }; menu.focus()</script>`
    expect(await found(menu(''), 3)).toEqual(['Copy link', 'Archive'].map((name) => `the entry on which one stands is too pale (1.1 on #ffffff): div "${name}" (.)`))
    expect(await found(menu('box-shadow: inset 3px 0 #1a73e8'), 3)).toEqual([])
    expect(await found(menu('background: #1a73e8; color: #fff'), 3)).toEqual([])

    // the box around a menu has the focus before one comes to an entry, and under the mouse the ground is enough
    expect(await found(`<style>[tabindex]:focus-visible { outline: none } [role="menuitem"] { background: #eef4f4 }</style><div role="dialog" aria-label="More" tabindex="-1" id="box"><div role="menu"><div role="menuitem" tabindex="-1">Share</div></div></div><script>box.focus()</script>`, 1)).toEqual([])
    await page!.mouse.move(60, 30)
    expect(await found(`<style>[role="menuitem"] { height: 40px; background: #eef4f4; outline: none }</style><div role="menu"><div role="menuitem" tabindex="-1" id="first">Share</div></div><script>first.focus()</script>`, 1)).toEqual([])
    await page!.mouse.move(0, 0)

    const list = (here: string) => `<style>[aria-selected="true"] { background: #eee; ${here} }</style><input role="combobox" aria-label="Person" aria-expanded="true" id="person">
      <div role="listbox" aria-label="People"><div role="option" id="ada" aria-selected="false">Ada</div><div role="option" id="ben" aria-selected="false">Ben</div></div>
      <script>person.onkeydown = (event) => { if (event.key !== 'ArrowDown') return; person.setAttribute('aria-activedescendant', 'ada'); ada.setAttribute('aria-selected', 'true') }</script>`
    expect(await found(list(''), 2)).toEqual(['the entry on which one stands is too pale (1.2 on #ffffff): div "Ada" (.)'])
    expect(await found(list('box-shadow: inset 3px 0 #1a73e8'), 2)).toEqual([])
    // the frame of the chosen cell of a sheet lies over the cell, and one beside it says nothing
    const sheet = (left: number) => `<style>[role=grid] { position: relative; height: 30px; outline: none } [role=grid] div { position: absolute; top: 0; width: 80px; height: 20px } .frame { box-shadow: inset 0 0 0 2px #1a73e8 }</style>
      <div role="grid" tabindex="0" aria-label="Parcels" aria-activedescendant="cell"><div role="gridcell" id="cell" style="left: 0">late</div><div role="gridcell" style="left: 90px">early</div><div class="frame" style="left: ${left}px"></div></div>`
    expect(await found(sheet(0), 1)).toEqual([])
    expect(await found(sheet(90), 1)).toEqual([expect.stringContaining('the line of the focus is too pale (1.0 on #ffffff): div "late"')])
  })

  test('what can be seen, what is switched off, what has words and what the browser draws are no faults', async () => {
    expect(await found(`<input aria-label="Name"><input class="pale" disabled aria-label="Off"><input style="border: 0; border-bottom: 2px solid #555" aria-label="Line">
      <div style="border: 1px solid #555"><input style="border: 0" aria-label="In a box"></div><input style="border: 0; background: #777" aria-label="Grey"><input type="checkbox" aria-label="Of the browser">
      <button aria-label="Close">${sign('#555')}</button><button>${sign('#ddd')} Close</button><button>One</button>
      <button role="checkbox" aria-checked="false" aria-label="Under the mouse" style="background: #eee">${sign('#555')}</button>
      ${bar('#00796b')} ${bar('#9dd', '1px solid #00796b')} ${arrow('#777')} <p>${dot('#00796b', 'role="img" aria-label="New"')} Ada</p> <p>${dot('#ddd')} Waits</p> <p><span role="img" aria-label="Star">★</span></p> <svg role="img" aria-label="Opened" width="90" height="20"><path d="M0 0h90" stroke="#ddd"/><path d="M0 9h90" stroke="#555"/></svg>`, 12)).toEqual([])
  })
})
