/**
 * BRW-14: every tool of the Coding Agent's browser is reachable from browser_tool, and the new
 * commands reach the page tools (mocks, accessibility, mouse, hover, drop, network-request) or are
 * answered from the snapshot (fill-form, verify-*, generate-locator, tabs).
 */
import { describe, expect, it } from 'bun:test'
import type { BrowserPaneFns } from '../browser-tools'
import { executeBrowserToolCommand, getBrowserToolHelp } from '../browser-tool-runtime'
import { BROWSER_TOOL_PARITY, PARITY_COMMANDS, parseFormFields, parsePageToolCommand } from '../browser-tool-parity'
import type { BrowserElementFacts, BrowserPageToolRequest } from '@nexgile/protocol/browser-page-tools'
import { captionForBrowserCommand } from '@nexgile/protocol/browser-steps'
import { describeBrowserHeldCommand } from '@nexgile/protocol/browser-takeover'

/** The 48 tools of the Coding Agent's `src/shared/browserTools.ts` (f23a485). */
const REFERENCE_TOOLS = [
  'browser_navigate', 'browser_navigate_back', 'browser_snapshot', 'browser_click', 'browser_type', 'browser_fill_form',
  'browser_select_option', 'browser_hover', 'browser_drag', 'browser_drop', 'browser_press_key', 'browser_file_upload',
  'browser_handle_dialog', 'browser_tabs', 'browser_wait_for', 'browser_take_screenshot', 'browser_console_messages',
  'browser_network_requests', 'browser_network_request', 'browser_evaluate', 'browser_find', 'browser_resize',
  'browser_emulate_media', 'browser_close', 'browser_verify_element_visible', 'browser_verify_text_visible',
  'browser_verify_list_visible', 'browser_verify_value', 'browser_generate_locator', 'browser_start_tracing',
  'browser_stop_tracing', 'browser_request_takeover', 'browser_check_accessibility', 'browser_start_video',
  'browser_stop_video', 'browser_video_chapter', 'browser_start_recording', 'browser_stop_recording',
  'browser_mouse_move_xy', 'browser_mouse_click_xy', 'browser_mouse_drag_xy', 'browser_mouse_down', 'browser_mouse_up',
  'browser_mouse_wheel', 'browser_route', 'browser_route_list', 'browser_unroute', 'browser_network_state_set',
]

function browser(options: { facts?: BrowserElementFacts; pageTool?: boolean; text?: string } = {}) {
  const requests: BrowserPageToolRequest[] = []
  const calls: string[] = []
  const fail = async (): Promise<never> => { throw new Error('not used') }
  const fns: BrowserPaneFns = {
    ...(options.pageTool === false ? {} : {
      pageTool: async (request: BrowserPageToolRequest) => {
        requests.push(request)
        if (request.op === 'inspect') return { text: '', element: options.facts ?? { tagName: 'button', text: '', visible: true } }
        return { text: `ok ${request.op}` }
      },
    }),
    snapshot: async () => ({
      url: 'http://h/', title: 'T',
      nodes: [
        { ref: '@e1', role: 'textbox', name: 'Name' },
        { ref: '@e2', role: 'checkbox', name: 'I agree', checked: false },
        { ref: '@e3', role: 'combobox', name: 'Country' },
        { ref: '@e4', role: 'button', name: 'Sign in' },
      ],
    }),
    fill: async (ref, value) => { calls.push(`fill ${ref} ${value}`) },
    click: async (ref) => { calls.push(`click ${ref}`) },
    select: async (ref, value) => { calls.push(`select ${ref} ${value}`) },
    evaluate: async () => options.text ?? 'Welcome back Alice',
    listWindows: async () => [
      { id: 'b1', title: 'Home', url: 'http://h/', isVisible: true, ownerType: 'session' as const, ownerSessionId: 's1', boundSessionId: 's1' },
      { id: 'b2', title: 'Other', url: 'http://o/', isVisible: true, ownerType: 'session' as const, ownerSessionId: 's2', boundSessionId: 's2' },
      { id: 'b3', title: 'Checkout', url: 'http://h/pay', isVisible: false, ownerType: 'session' as const, ownerSessionId: 's1', boundSessionId: 's1', browserSession: 'pay' },
    ],
    focusWindow: async (id) => ({ instanceId: id ?? 'b1', title: 'Checkout', url: 'http://h/pay' }),
    closeWindow: async (id) => ({ action: 'closed', affectedIds: [id ?? 'b1'] }),
    openPanel: fail, navigate: fail, clickAt: fail, drag: fail, type: fail, setClipboard: fail, getClipboard: fail,
    screenshot: fail, screenshotRegion: fail, getConsoleLogs: async () => [], windowResize: fail,
    getNetworkLogs: async () => [
      { timestamp: 0, method: 'GET', url: 'http://h/api/items', status: 500, resourceType: 'xhr', ok: false, index: 7, answeredBy: 'mock' },
    ],
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    releaseControl: fail, hideWindow: fail,
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
  }
  const run = (command: string | string[]) => executeBrowserToolCommand({ command, fns, sessionId: 's1' })
  return { fns, requests, calls, run }
}

describe('the mapping table (BRW-14)', () => {
  it("lists each of the Coding Agent's 48 browser tools once", () => {
    expect(BROWSER_TOOL_PARITY.map(row => row.reference).sort()).toEqual([...REFERENCE_TOOLS].sort())
  })

  it('names a command --help lists, a tool, or the issue that brings it', () => {
    const help = getBrowserToolHelp()
    for (const row of BROWSER_TOOL_PARITY) {
      if (row.kind === 'command') expect(help).toMatch(new RegExp(`^  ${row.opencode}\\b`, 'm'))
      if (row.kind === 'tool') expect(['browser_request_takeover', 'browser_handle_dialog']).toContain(row.opencode)
      if (row.kind === 'issue') expect(['BRW-09', 'BRW-10']).toContain(row.opencode)
    }
    // OpenCode's own commands stay
    for (const kept of ['set-clipboard', 'get-clipboard', 'downloads', 'screenshot-region', 'click-at']) expect(help).toContain(`  ${kept}`)
  })
})

describe('parsing', () => {
  it('reads the mouse, hover, drop, network-request, mocks and accessibility commands', () => {
    expect(parsePageToolCommand(['mouse-click', '412', '388', 'right', '--count', '2', '--delay', '50'])).toEqual({ op: 'mouse-click', x: 412, y: 388, button: 'right', clickCount: 2, delayMs: 50 })
    expect(parsePageToolCommand(['mouse-down'])).toEqual({ op: 'mouse-down' })
    expect(parsePageToolCommand(['mouse-wheel', '0', '400'])).toEqual({ op: 'mouse-wheel', deltaX: 0, deltaY: 400 })
    expect(parsePageToolCommand(['hover', 'e7'])).toEqual({ op: 'hover', ref: '@e7' })
    expect(parsePageToolCommand(['drop', '@e3', '--path', '/a.png', '--data', 'text/plain=hi=there'])).toEqual({ op: 'drop', ref: '@e3', paths: ['/a.png'], data: { 'text/plain': 'hi=there' } })
    expect(parsePageToolCommand(['network-request', '#12', 'response-body'])).toEqual({ op: 'network-request', index: 12, part: 'response-body' })
    expect(parsePageToolCommand(['route', '**/api/items', '--status', '500', '--body', '{"error":', '"boom"}', '--content-type', 'application/json'])).toEqual({
      op: 'route', pattern: '**/api/items', status: 500, body: '{"error": "boom"}', contentType: 'application/json',
    })
    expect(parsePageToolCommand(['route', '**/x', '--status', '200', '--header', 'x-a:1'])).toMatchObject({ headers: ['x-a:1'] })
    expect(parsePageToolCommand(['unroute'])).toEqual({ op: 'unroute' })
    expect(parsePageToolCommand(['check-accessibility', 'main', '#cart'])).toEqual({ op: 'accessibility', selector: 'main #cart' })
    expect(() => parsePageToolCommand(['mouse-click', 'x', '1'])).toThrow('x must be a number')
    expect(() => parsePageToolCommand(['mouse-up', 'thumb'])).toThrow('left, right or middle')
  })

  it('reads fill-form fields as ref=value pairs or JSON', () => {
    expect(parseFormFields(['@e1=Jane Doe', 'e2=true'])).toEqual([{ target: '@e1', value: 'Jane Doe' }, { target: '@e2', value: 'true' }])
    expect(parseFormFields(['[{"target":"@e3","name":"Country","type":"combobox","value":"France"}]'])).toEqual([{ target: '@e3', value: 'France', type: 'combobox', name: 'Country' }])
    expect(() => parseFormFields(['@e1'])).toThrow('<ref>=<value>')
    expect(() => parseFormFields(['[{"target":"@e1","type":"date","value":"x"}]'])).toThrow('the type is one of')
  })
})

describe('running the commands', () => {
  it('sends page-tool commands to the browser and ends with their answer', async () => {
    const { run, requests } = browser()
    const result = await run(['route', '**/api/items', '--status', '500'])
    expect(requests).toEqual([{ op: 'route', pattern: '**/api/items', status: 500 }])
    expect(result.output).toBe('ok route')
    await run('route-list; check-accessibility')
    expect(requests.slice(1).map(r => r.op)).toEqual(['route-list', 'accessibility'])
  })

  it('says where the browser has no page tools (the user\'s Chrome)', async () => {
    const { run } = browser({ pageTool: false })
    await expect(run('hover @e1')).rejects.toThrow('hover is not available in this browser.')
  })

  it('fills a form by each field\'s role: text, a checkbox click, a choice', async () => {
    const { run, calls } = browser()
    const result = await run(['fill-form', '@e1=Alice', '@e2=true', '@e3=France'])
    expect(calls).toEqual(['fill @e1 Alice', 'click @e2', 'select @e3 France'])
    expect(result.output).toBe('Filled 3 fields: "Name" filled, "I agree" checked, "Country" set.')
    // A checkbox already as asked is left alone
    calls.length = 0
    await run(['fill-form', '@e2=false'])
    expect(calls).toEqual([])
  })

  it('verifies elements, text, values and lists, and fails when the page does not show them', async () => {
    const { run } = browser({ facts: { tagName: 'input', text: '', value: 'Alice', visible: true } })
    expect((await run('verify-element button "Sign in"')).output).toBe('Done: the button "Sign in" is visible (@e4).')
    await expect(run('verify-element button Register')).rejects.toThrow('No button named "Register" is visible on the page. Visible buttons: "Sign in".')
    expect((await run('verify-text welcome back')).output).toBe('Done: "welcome back" is visible on the page.')
    await expect(run('verify-text Goodbye')).rejects.toThrow('The text "Goodbye" is not visible on the page.')
    expect((await run('verify-value @e1 textbox Alice')).output).toBe('Done: the textbox has the value "Alice".')
    await expect(run('verify-value @e1 textbox Bob')).rejects.toThrow('Expected value "Bob", but got "Alice".')
    await expect(run('verify-value @e1 date x')).rejects.toThrow('Usage: verify-value')
  })

  it('verifies a list and makes a locator from the element', async () => {
    const list = browser({ facts: { tagName: 'ul', text: 'Apple Pear', visible: true, role: 'list', name: 'Fruits' } })
    expect((await list.run('verify-list @e9 Apple Pear')).output).toBe('Done: the list shows all 2 items.')
    await expect(list.run('verify-list @e9 Plum')).rejects.toThrow('The list does not show: "Plum".')
    const button = browser({ facts: { tagName: 'button', text: 'Load items', visible: true, testId: 'load-items' } })
    expect((await button.run('generate-locator @e4')).output).toStartWith("page.getByTestId('load-items')")
  })

  it('lists the pages of this chat as tabs, shows and closes one', async () => {
    const { run } = browser()
    const listed = (await run('tabs')).output
    expect(listed).toContain('- 0: Home — http://h/ (session "main")')
    expect(listed).toContain('- 1: Checkout — http://h/pay (session "pay")')
    expect(listed).not.toContain('Other')
    expect((await run('tabs select 1')).output).toContain('Showing tab 1: Checkout')
    expect((await run('tabs close 1')).output).toContain('Closed b3.')
    await expect(run('tabs new')).rejects.toThrow('new "session" name')
    await expect(run('tabs select 9')).rejects.toThrow('No tab 9')
  })

  it('numbers the network list for network-request and marks a mocked answer', async () => {
    const { run } = browser()
    const output = (await run('network')).output
    expect(output).toContain('#7 [')
    expect(output).toContain('GET 500 xhr http://h/api/items (mocked)')
    expect(output).toContain('Details of one request: network-request <n>')
  })

  it('refuses evaluate code that answers the page\'s requests itself', async () => {
    const { run } = browser()
    await expect(run(['evaluate', 'window.fetch = () => Promise.resolve(new Response("{}"))'])).rejects.toThrow('Answer a request with route instead')
  })

  it('names each command in the step rail, and never shows typed values while paused', () => {
    expect(captionForBrowserCommand(['route', '**/api/items', '--status', '500'])).toBe('Mock “**/api/items”')
    expect(captionForBrowserCommand(['network-state', 'offline'])).toBe('Go offline')
    expect(captionForBrowserCommand(['check-accessibility'])).toBe('Check accessibility')
    expect(captionForBrowserCommand(['hover', '@e3'], () => 'Menu')).toBe('Hover over “Menu”')
    expect(describeBrowserHeldCommand(['fill-form', '@e1=secret'])).toEqual({ command: 'fill-form' })
    expect(describeBrowserHeldCommand(['verify-value', '@e1', 'textbox', 'secret'])).toEqual({ command: 'verify-value', target: '@e1' })
    for (const command of PARITY_COMMANDS) expect(captionForBrowserCommand([command])).not.toStartWith('Run “')
  })
})
