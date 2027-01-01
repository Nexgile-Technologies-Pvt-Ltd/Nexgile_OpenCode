/**
 * The web host's browser methods (WEB-02, `../methods/`), each group on the stand-in page:
 * links, windows and tabs, the unread badge, edit commands, the colour theme between tabs, crash
 * consent, and the read-only and placeholder answers.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { CRASH_CONSENT_KEY } from '../crash'
import { titleWithCount } from '../methods/badge'
import { COLOR_THEME_KEY, DEFAULT_COLOR_THEME } from '../methods/color-theme'
import { PRIVACY_POLICY_URL } from '../methods/crash-consent'
import { DEFAULT_EDITOR_SETTINGS } from '../methods/editor-settings'
import { INPUT_SETTINGS_KEY } from '../methods/input-settings'
import { READ_ONLY_KEYBINDINGS } from '../methods/keybindings'
import { workspacePageUrl } from '../methods/window'
import { FakePage, setupHost } from './fakes'

setupI18n()

describe('openUrl (step 6)', () => {
  test('a web or mailto link opens in the same call, with no round trip to the runner', async () => {
    const { api, client, page } = setupHost()
    const call = api.openUrl('https://example.com/page')
    // Opened before the promise settles: the click's call stack
    expect(page.external).toEqual(['https://example.com/page'])
    await call
    await api.openUrl('mailto:someone@example.com')
    expect(page.external).toEqual(['https://example.com/page', 'mailto:someone@example.com'])
    expect(client.invoked).toEqual([])
  })

  test('a nexgilecode:// link to a page or an action of the app navigates here, with no round trip to the runner', async () => {
    const { api, client, page } = setupHost()
    const followed: unknown[] = []
    const stop = api.onDeepLinkNavigate(navigation => { followed.push(navigation) })
    await api.openUrl('nexgilecode://skills/skill/bts-names')
    await api.openUrl('nexgilecode://action/new-session?input=hi&send=true')
    expect(followed).toEqual([{ view: 'skills/skill/bts-names' }, { action: 'new-session', actionParams: { input: 'hi', send: 'true' } }])
    stop()
    await api.openUrl('nexgilecode://skills')
    expect(followed).toHaveLength(2)
    // Another workspace of the runner is another page
    await api.openUrl('nexgilecode://workspace/w2/allSessions/session/s1')
    expect(page.assigned).toEqual(['http://localhost:5180/__dev/runner?ws=w2&route=allSessions%2Fsession%2Fs1'])
    expect(page.external).toEqual([])
    expect(client.invoked).toEqual([])
  })

  test('"Open in new window" is a new tab on that page; of an action only what a link may do goes along', async () => {
    const { api, page } = setupHost()
    await api.switchWorkspace('demo')
    await api.openUrl('nexgilecode://projects/project/magma?window=focused')
    await api.openUrl('nexgilecode://action/new-session?window=focused&input=hi&send=true&mode=allow-all')
    await api.openUrl('nexgilecode://action/delete-source/github?window=focused')
    expect(page.tabs).toEqual([
      'http://localhost:5180/__dev/runner?ws=demo&route=projects%2Fproject%2Fmagma',
      'http://localhost:5180/__dev/runner?ws=demo&route=action%2Fnew-session%3Finput%3Dhi',
    ])
  })

  test('a tab opened for an action starts it once, when the app listens', async () => {
    const page = new FakePage()
    page.href = () => 'http://localhost:5180/__dev/runner?ws=demo&route=action%2Fnew-session%3Finput%3Dhi'
    const { api } = setupHost({ page })
    expect(await api.deepLinkListenerReady()).toEqual([{ action: 'new-session', actionParams: { input: 'hi' } }])
    expect(await api.deepLinkListenerReady()).toEqual([])
  })

  test('any other nexgilecode:// link is the runner\'s to answer', async () => {
    const { api, client } = setupHost()
    await api.openUrl('nexgilecode://mcp/install?name=x')
    expect(client.invoked).toEqual([['shell:openUrl', ['nexgilecode://mcp/install?name=x']]])
  })

  test('dangerous links open nothing and reject with the blocked-URL message', async () => {
    const { api, client, page } = setupHost()
    for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'C:\\Windows\\system32\\calc.exe']) {
      await expect(api.openUrl(url)).rejects.toThrow()
    }
    expect(page.external).toEqual([])
    expect(client.invoked).toEqual([])
  })

  test('a page that throws while opening rejects instead of throwing', async () => {
    const page = new FakePage()
    page.openExternal = () => { throw new Error('blocked') }
    const { api } = setupHost({ page })
    await expect(api.openUrl('https://example.com')).rejects.toThrow('blocked')
  })

  test('openNotices opens the web app\'s notices page in the same call and answers "" as the desktop does (OPS-14)', async () => {
    const { api, client, page } = setupHost()
    const call = api.openNotices()
    expect(page.external).toEqual(['/legal/notices'])
    expect(await call).toBe('')
    expect(client.invoked).toEqual([])
    const blocked = new FakePage()
    blocked.openExternal = () => { throw new Error('pop-up blocked') }
    expect(await setupHost({ page: blocked }).api.openNotices()).toBe('pop-up blocked')
  })
})

describe('windows and tabs', () => {
  test('workspacePageUrl keeps the page and replaces the query', () => {
    expect(workspacePageUrl('http://localhost:5180/__dev/runner?ws=a&route=settings#x', 'w2')).toBe('http://localhost:5180/__dev/runner?ws=w2')
    expect(workspacePageUrl('https://app.example/o/acme/agents/w/w1?ws=w1', 'w1', 'allSessions/session/s1')).toBe('https://app.example/o/acme/agents/w/w1?ws=w1&route=allSessions%2Fsession%2Fs1')
  })

  test('openWorkspace loads the other workspace in this tab, or focuses for the same one', async () => {
    const { api, page } = setupHost()
    await api.switchWorkspace('w1')
    await api.openWorkspace('w1')
    expect(page.focused).toBe(1)
    expect(page.assigned).toEqual([])
    await api.openWorkspace('w2')
    expect(page.assigned).toEqual(['http://localhost:5180/__dev/runner?ws=w2'])
  })

  test('openSessionInNewWindow opens a tab on the session route; menuNewWindow the same page', async () => {
    const { api, page } = setupHost()
    await api.openSessionInNewWindow('w1', 's1')
    await api.menuNewWindow()
    expect(page.tabs).toEqual([
      'http://localhost:5180/__dev/runner?ws=w1&route=allSessions%2Fsession%2Fs1',
      'http://localhost:5180/__dev/runner?ws=demo',
    ])
  })

  test('the close question and window buttons do nothing; showInMainWindow focuses; the window state', async () => {
    const { api, client, page } = setupHost()
    await api.closeWindow()
    await api.confirmCloseWindow()
    await api.cancelCloseWindow()
    await api.setTrafficLightsVisible(false)
    await api.showInMainWindow('allSessions')
    expect(page.focused).toBe(1)
    expect(await api.menuGetWindowState()).toEqual({ maximized: false, fullscreen: false })
    page.fullscreen = true
    expect(await api.menuGetWindowState()).toEqual({ maximized: false, fullscreen: true })
    expect(client.invoked).toEqual([])
  })
})

describe('the unread badge', () => {
  test('titleWithCount: a (N) prefix, replaced not stacked, none at 0, 99+ above 99', () => {
    expect(titleWithCount('Nexgile', 3)).toBe('(3) Nexgile')
    expect(titleWithCount('(3) Nexgile', 5)).toBe('(5) Nexgile')
    expect(titleWithCount('(5) Nexgile', 0)).toBe('Nexgile')
    expect(titleWithCount('(99+) Nexgile', 120)).toBe('(99+) Nexgile')
    expect(titleWithCount('Nexgile', Number.NaN)).toBe('Nexgile')
    expect(titleWithCount('Nexgile', -2)).toBe('Nexgile')
  })

  test('refreshBadge shows this workspace\'s count and follows the runner\'s push, subscribing once', async () => {
    const { api, client, page } = setupHost()
    await api.switchWorkspace('w1')
    client.answers.set('sessions:getUnreadSummary', { totalUnreadSessions: 7, byWorkspace: { w1: 2, w2: 5 } })
    await api.refreshBadge()
    expect(page.title).toBe('(2) Nexgile')
    await api.setDockIconWithBadge('data:image/png;base64,AAAA')
    expect(client.pushListeners.get('sessions:unreadSummaryChanged')?.size).toBe(1)
    client.push('sessions:unreadSummaryChanged', { totalUnreadSessions: 0, byWorkspace: { w1: 0 } })
    expect(page.title).toBe('Nexgile')
  })

  test('without this workspace in the summary the total counts; a failed read leaves the title and logs', async () => {
    const { api, client, page, logged } = setupHost()
    client.answers.set('sessions:getUnreadSummary', { totalUnreadSessions: 4, byWorkspace: {} })
    await api.refreshBadge()
    expect(page.title).toBe('(4) Nexgile')
    client.answers.set('sessions:getUnreadSummary', () => Promise.reject(new Error('offline')))
    await expect(api.refreshBadge()).resolves.toBeUndefined()
    expect(page.title).toBe('(4) Nexgile')
    expect(logged.some(([line]) => line.includes('unread count'))).toBe(true)
  })
})

describe('edit commands', () => {
  test('undo, redo, cut, copy and select all run on the focused element', async () => {
    const { api, page } = setupHost()
    await api.menuUndo()
    await api.menuRedo()
    await api.menuCut()
    await api.menuCopy()
    await api.menuSelectAll()
    expect(page.commands.map(([command]) => command)).toEqual(['undo', 'redo', 'cut', 'copy', 'selectAll'])
  })

  test('paste inserts the clipboard text; a refused clipboard or insert asks for the keys', async () => {
    const { api, page } = setupHost()
    page.clipboard = 'pasted'
    await api.menuPaste()
    expect(page.commands).toEqual([['insertText', 'pasted']])
    page.clipboardRefused = true
    await api.menuPaste()
    page.clipboardRefused = false
    page.refusedCommands.add('insertText')
    await api.menuPaste()
    expect(page.toasts.map(toast => toast.message)).toEqual([en['web.host.pasteWithKeys'], en['web.host.pasteWithKeys']])
  })

  test('an empty clipboard inserts nothing and says nothing', async () => {
    const { api, page } = setupHost()
    await api.menuPaste()
    expect(page.commands).toEqual([])
    expect(page.toasts).toEqual([])
  })
})

describe('how a person types, per browser (#1230)', () => {
  test('the defaults until set, then kept in this browser and never sent to the shared workspace', async () => {
    const { api, page, client } = setupHost()
    expect([await api.getSendMessageKey(), await api.getSpellCheck(), await api.getAutoCapitalisation()]).toEqual(['enter', false, false])
    await api.setSendMessageKey('cmd-enter')
    await api.setSpellCheck(true)
    await api.setAutoCapitalisation(true)
    expect(JSON.parse(page.storageArea!.data.get(INPUT_SETTINGS_KEY)!)).toEqual({ autoCapitalisation: true, spellCheck: true, sendMessageKey: 'cmd-enter', promptHints: true })
    expect([await api.getSendMessageKey(), await api.getSpellCheck(), await api.getAutoCapitalisation()]).toEqual(['cmd-enter', true, true])
    // EVR-6: hints are wanted until "Do not show again"; whether there are any is the organisation's switch
    expect(await api.getPromptHints()).toBe(true)
    await api.setPromptHints(false)
    expect(await setupHost({ page }).api.getPromptHints()).toBe(false)
    expect(client.invoked).toEqual([])
  })

  test('a change reaches this tab and the person\'s other tabs, until they stop listening', async () => {
    const page = new FakePage()
    const first = setupHost({ page })
    const second = setupHost({ page })
    const here: unknown[] = []
    const there: unknown[] = []
    first.api.onInputSettingsChanged(settings => here.push(settings))
    const off = second.api.onInputSettingsChanged(settings => there.push(settings))
    await first.api.setSendMessageKey('cmd-enter')
    const now = { autoCapitalisation: false, spellCheck: false, sendMessageKey: 'cmd-enter', promptHints: true }
    expect({ here, there }).toEqual({ here: [now], there: [now] })
    off()
    await first.api.setSpellCheck(true)
    expect(there).toHaveLength(1)
  })

  test('storage refused holds for this page; what another version kept reads as the default', async () => {
    const page = new FakePage()
    page.storageArea!.refuse = true
    const { api } = setupHost({ page })
    await api.setSendMessageKey('cmd-enter')
    await api.setSpellCheck(true)
    expect([await api.getSendMessageKey(), await api.getSpellCheck()]).toEqual(['cmd-enter', true])
    const other = setupHost()
    other.page.storageArea!.data.set(INPUT_SETTINGS_KEY, JSON.stringify({ sendMessageKey: 'space', spellCheck: 'yes', autoCapitalisation: true, promptHints: 'no' }))
    expect([await other.api.getSendMessageKey(), await other.api.getSpellCheck(), await other.api.getAutoCapitalisation(), await other.api.getPromptHints()]).toEqual(['enter', false, true, true])
  })
})

describe('the colour theme, per browser', () => {
  test('default until set, then kept in this browser', async () => {
    const { api, page, client } = setupHost()
    expect(await api.getColorTheme()).toBe(DEFAULT_COLOR_THEME)
    await api.setColorTheme('nord')
    expect(page.storageArea!.data.get(COLOR_THEME_KEY)).toBe('"nord"')
    expect(await api.getColorTheme()).toBe('nord')
    // The runner's shared config is never changed
    expect(client.invoked).toEqual([])
  })

  test('storage refused: holds for this page', async () => {
    const page = new FakePage()
    page.storageArea!.refuse = true
    const { api } = setupHost({ page })
    await api.setColorTheme('nord')
    expect(await api.getColorTheme()).toBe('nord')
    await expect(api.setColorTheme('')).rejects.toThrow()
  })

  test('preferences reach this person\'s other tabs, not the sender, and only well-formed ones', async () => {
    const page = new FakePage()
    const first = setupHost({ page })
    const second = setupHost({ page })
    const seen: unknown[] = []
    const mine: unknown[] = []
    const off = second.api.onThemePreferencesChange(prefs => seen.push(prefs))
    first.api.onThemePreferencesChange(prefs => mine.push(prefs))
    await first.api.broadcastThemePreferences({ mode: 'dark', colorTheme: 'nord', font: 'inter' })
    await first.api.broadcastThemePreferences({ mode: 1 } as never)
    expect(seen).toEqual([{ mode: 'dark', colorTheme: 'nord', font: 'inter' }])
    expect(mine).toEqual([])
    off()
    await first.api.broadcastThemePreferences({ mode: 'light', colorTheme: 'nord', font: 'inter' })
    expect(seen).toHaveLength(1)
  })

  test('no BroadcastChannel: broadcasting does nothing and listening gives a no-op', async () => {
    const page = new FakePage()
    page.broadcastChannel = (() => null) as unknown as FakePage['broadcastChannel']
    const { api } = setupHost({ page })
    await expect(api.broadcastThemePreferences({ mode: 'dark', colorTheme: 'x', font: 'y' })).resolves.toBeUndefined()
    expect(typeof api.onThemePreferencesChange(() => {})).toBe('function')
  })
})

describe('crash report consent', () => {
  function withReporter(enabled = true) {
    const changes: Array<string | undefined> = []
    const page = new FakePage()
    const host = setupHost({ page, deps: { crash: { enabled, consentChanged: answer => changes.push(answer), captureException: () => {} } } })
    return { ...host, changes }
  }

  test('unset first, then the stored answer; the reporter hears each change', async () => {
    const { api, page, changes } = withReporter()
    expect(await api.getCrashReportingStatus()).toEqual({ consent: 'unset', available: true, privacyPolicyUrl: PRIVACY_POLICY_URL })
    expect((await api.setCrashReportingConsent('granted')).consent).toBe('granted')
    expect(page.storageArea!.data.get(CRASH_CONSENT_KEY)).toBe('"granted"')
    await api.setCrashReportingConsent('denied')
    expect(changes).toEqual(['granted', 'denied'])
    expect((await api.getCrashReportingStatus()).consent).toBe('denied')
  })

  test('no DSN in this build: not available, so the app asks nothing', async () => {
    const { api } = withReporter(false)
    expect((await api.getCrashReportingStatus()).available).toBe(false)
  })

  test('storage refused: the answer holds for this page; anything but yes or no is refused', async () => {
    const { api, page } = withReporter()
    page.storageArea!.refuse = true
    expect((await api.setCrashReportingConsent('granted')).consent).toBe('granted')
    expect((await api.getCrashReportingStatus()).consent).toBe('granted')
    await expect(api.setCrashReportingConsent('maybe' as never)).rejects.toThrow()
  })
})

describe('read-only and placeholder answers', () => {
  test('shortcuts are read-only and the change listener is a no-op', async () => {
    const { api, client } = setupHost()
    expect(await api.getKeybindings()).toEqual(READ_ONLY_KEYBINDINGS)
    expect(READ_ONLY_KEYBINDINGS.editable).toBe(false)
    const off = api.onKeybindingsChanged(() => {})
    off()
    await expect(api.updateKeybinding('app.newChat', { kind: 'reset' } as never)).rejects.toMatchObject({ code: 'host_unavailable', message: en['web.host.shortcutsReadOnly'] })
    expect(client.invoked).toEqual([])
  })

  test('the editor settings are the defaults, not editable', async () => {
    const { api } = setupHost()
    expect(await api.getEditorSettings()).toEqual(DEFAULT_EDITOR_SETTINGS)
  })

  test('the artifact frame theme methods answer as the browser preview does until WEB-13', async () => {
    const { api } = setupHost()
    expect(await api.setArtifactFrameTheme('dark')).toBe(false)
    expect(await api.collectArtifactFrameFormState('frame-1')).toBeNull()
    expect(await api.restoreArtifactFrameFormState('frame-1', {} as never)).toBeNull()
  })

  test('openFolderDialog answers with the page\'s own folder dialog; without one, no folder and a log line', async () => {
    const { api, logged } = setupHost()
    expect(await api.openFolderDialog()).toBeNull()
    expect(logged).toHaveLength(1)
    api.setFolderDialogHandler!(async () => '/data/workspace/acme/shop')
    expect(await api.openFolderDialog()).toBe('/data/workspace/acme/shop')
    api.setFolderDialogHandler!(null)
    expect(await api.openFolderDialog()).toBeNull()
  })

  test('deepLinkListenerReady answers none waiting', async () => {
    const { api } = setupHost()
    expect(await api.deepLinkListenerReady()).toEqual([])
  })

  test('debugLog writes to the console only', () => {
    const { api, client } = setupHost()
    const lines: unknown[][] = []
    const real = console.debug
    console.debug = (...args: unknown[]) => { lines.push(args) }
    try {
      api.debugLog('hello', 1)
    } finally {
      console.debug = real
    }
    expect(lines).toEqual([['[renderer]', 'hello', 1]])
    expect(client.invoked).toEqual([])
  })
})
