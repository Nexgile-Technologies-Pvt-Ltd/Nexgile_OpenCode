/**
 * Extensions (#67): manifests, organization policy, the Open VSX client, installing (.vsix,
 * folders, registry), contributions (languages, grammars, themes, snippets, keybindings) and the
 * VS Code conversions (themes, language configuration).
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { strToU8, zipSync } from 'fflate'
import { activationEventsFor, activatesOn, engineSatisfied, keybindingKeyFor, parseExtensionManifest, safeRelativePath } from '../manifest'
import { isExtensionAllowed, machinePolicyFilePath, mergePolicies, normalizeRegistryUrl, parseRegQuery, policyFromValues, readExtensionPolicy } from '../policy'
import { getRegistryExtension, isAllowedDownloadUrl, searchRegistry, type Fetch } from '../registry'
import {
  cleanUpStrayFolders, installFromFolder, installVsix, listInstalled, loadIndex, readVsix, setEditorColorTheme, setExtensionConfiguration,
  setExtensionEnabled, setUserRegistryUrl, uninstallExtension,
} from '../storage'
import { collectContributions, configurationDefaults, loadMonacoTheme, readGrammarFile, resolveInExtension } from '../contributions'
import { effectiveRegistryUrl, installFromRegistry } from '../install'
import { parseSnippetFile, snippetsForLanguage } from '../snippets'
import { normalizeColor, toMonacoTheme } from '../theme'
import { toMonacoLanguageConfiguration } from '../language-configuration'
import { compareVersions, findVsCodeExtensions } from '../vscode-extensions'

function extensionFiles(version = '1.0.0', overrides: Record<string, unknown> = {}): Record<string, string> {
  return {
    'package.json': JSON.stringify({
      publisher: 'Acme', name: 'demo', version, displayName: '%name%', engines: { vscode: '^1.80.0' }, main: './out/ext.js',
      activationEvents: ['onStartupFinished'],
      contributes: {
        languages: [{ id: 'acme', extensions: ['.acme'], aliases: ['Acme'], configuration: './lang.json' }],
        grammars: [{ language: 'acme', scopeName: 'source.acme', path: './syntaxes/acme.json' }, { scopeName: 'bad', path: '../../etc/passwd' }],
        themes: [{ label: 'Acme Dark', uiTheme: 'vs-dark', path: './themes/dark.json' }],
        snippets: [{ language: 'acme', path: './snippets.json' }],
        commands: [{ command: 'acme.run', title: 'Run', category: 'Acme' }],
        keybindings: [{ command: 'acme.run', key: 'ctrl+r', mac: 'cmd+r', when: 'editorTextFocus' }],
        configuration: [{ properties: { 'acme.level': { type: 'number', default: 3 } } }, { properties: { 'acme.name': { type: 'string', default: 'x' } } }],
      },
      ...overrides,
    }),
    'package.nls.json': JSON.stringify({ name: 'Acme Demo' }),
    'out/ext.js': 'exports.activate = () => {}',
    'lang.json': '{ /* JSONC */ "comments": { "lineComment": "//" }, "brackets": [["{", "}"]], }',
    'syntaxes/acme.json': JSON.stringify({ scopeName: 'source.acme', patterns: [] }),
    'themes/dark.json': JSON.stringify({ include: './base.json', colors: { 'editor.background': '#123' }, tokenColors: [{ scope: 'keyword', settings: { foreground: '#ff0000' } }] }),
    'themes/base.json': JSON.stringify({ colors: { 'editor.foreground': '#eeeeee', 'editor.background': '#000000' }, tokenColors: [{ scope: 'comment', settings: { foreground: '#00ff00', fontStyle: 'italic' } }] }),
    'snippets.json': JSON.stringify({ Log: { prefix: ['log', 'lg'], body: ['print($1)', '$0'], description: 'Print' } }),
  }
}

function vsix(files: Record<string, string>): Uint8Array {
  const entries: Record<string, Uint8Array> = { 'extension.vsixmanifest': strToU8('<x/>') }
  for (const [path, content] of Object.entries(files)) entries[`extension/${path}`] = strToU8(content)
  return zipSync(entries)
}

let root = ''
let dir = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'extensions-'))
  dir = join(root, 'extensions')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('manifest', () => {
  it('reads an extension package.json with its NLS strings', () => {
    const files = extensionFiles()
    const read = parseExtensionManifest(JSON.parse(files['package.json']!), JSON.parse(files['package.nls.json']!))
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const { manifest } = read
    expect(manifest.id).toBe('acme.demo')
    expect(manifest.displayName).toBe('Acme Demo')
    expect(manifest.main).toBe('out/ext.js')
    // A grammar path leaving the folder is dropped
    expect(manifest.contributes.grammars.map(g => g.scopeName)).toEqual(['source.acme'])
    expect(manifest.contributes.configuration).toEqual({ 'acme.level': { type: 'number', default: 3 }, 'acme.name': { type: 'string', default: 'x' } })
    expect(activationEventsFor(manifest).sort()).toEqual(['onCommand:acme.run', 'onLanguage:acme', 'onStartupFinished'])
  })

  it('rejects manifests without an id', () => {
    expect(parseExtensionManifest({ name: 'x', version: '1' })).toEqual({ ok: false, error: 'package.json has no "publisher"' })
    expect(parseExtensionManifest({ publisher: 'a b', name: 'x', version: '1' }).ok).toBe(false)
  })

  it('checks paths, activation, keys and engines', () => {
    expect(safeRelativePath('./a/b.json')).toBe('a/b.json')
    expect(safeRelativePath('../x')).toBeUndefined()
    expect(safeRelativePath('/etc/x')).toBeUndefined()
    expect(safeRelativePath('C:\\x')).toBeUndefined()
    expect(activatesOn(['*'], 'onLanguage:x')).toBe(true)
    expect(activatesOn(['onLanguage:y'], 'onLanguage:x')).toBe(false)
    expect(keybindingKeyFor({ command: 'c', key: 'ctrl+r', mac: 'cmd+r' }, 'darwin')).toBe('cmd+r')
    expect(keybindingKeyFor({ command: 'c', key: 'ctrl+r', mac: 'cmd+r' }, 'linux')).toBe('ctrl+r')
    expect(engineSatisfied('^1.80.0', '1.95.0')).toBe(true)
    expect(engineSatisfied('^1.99.0', '1.95.0')).toBe(false)
    expect(engineSatisfied('*', '1.95.0')).toBe(true)
  })
})

describe('policy', () => {
  it('reads the keys from JSON, plist and registry values', () => {
    expect(policyFromValues({ ExtensionRegistryUrl: 'https://vsx.example.com/', ExtensionsAllowed: 'Acme, ms-python.python', ExtensionsInstallDisabled: 1 })).toEqual({
      registryUrl: 'https://vsx.example.com', allowed: ['acme', 'ms-python.python'], installDisabled: true,
    })
    expect(policyFromValues({ ExtensionRegistryUrl: 'ftp://x' })).toEqual({})
    expect(normalizeRegistryUrl('http://localhost:3000/')).toBe('http://localhost:3000')
  })

  it('lets the first source that sets a key win', () => {
    const policy = mergePolicies([
      { name: 'Group Policy (HKLM)', values: { ExtensionRegistryUrl: 'https://a.example.com' } },
      { name: '/etc/nexgile-code/policies.json', values: { ExtensionRegistryUrl: 'https://b.example.com', ExtensionsAllowed: ['acme'] } },
      { name: 'empty', values: {} },
    ])
    expect(policy).toEqual({ registryUrl: 'https://a.example.com', allowed: ['acme'], sources: ['Group Policy (HKLM)', '/etc/nexgile-code/policies.json'] })
  })

  it('allows extensions by id, publisher or *', () => {
    expect(isExtensionAllowed({}, 'a.b')).toBe(true)
    expect(isExtensionAllowed({ allowed: ['acme'] }, 'Acme.demo')).toBe(true)
    expect(isExtensionAllowed({ allowed: ['acme.other'] }, 'acme.demo')).toBe(false)
    expect(isExtensionAllowed({ allowed: ['*'] }, 'x.y')).toBe(true)
    expect(isExtensionAllowed({ allowed: [] }, 'x.y')).toBe(false)
  })

  it('parses Group Policy registry values', () => {
    const output = [
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Nexgile\\NexgileCode',
      '    ExtensionRegistryUrl    REG_SZ    https://vsx.corp',
      '    ExtensionsAllowed    REG_MULTI_SZ    acme\\0ms-python.python',
      '    ExtensionsInstallDisabled    REG_DWORD    0x1',
    ].join('\r\n')
    expect(policyFromValues(parseRegQuery(output))).toEqual({ registryUrl: 'https://vsx.corp', allowed: ['acme', 'ms-python.python'], installDisabled: true })
  })

  it('reads NEXGILE_POLICY_FILE and the machine file for the platform', () => {
    const file = join(root, 'policy.json')
    writeFileSync(file, JSON.stringify({ ExtensionRegistryUrl: 'https://vsx.test', ExtensionsAllowed: ['acme'] }))
    expect(readExtensionPolicy('linux', { NEXGILE_POLICY_FILE: file })).toMatchObject({ registryUrl: 'https://vsx.test', allowed: ['acme'], sources: [file] })
    expect(machinePolicyFilePath('linux', {})).toBe('/etc/nexgile-code/policies.json')
    expect(machinePolicyFilePath('win32', { ProgramData: 'D:\\PD' })).toContain('Nexgile Code')
    expect(machinePolicyFilePath('darwin', {})).toBe('/Library/Application Support/Nexgile Code/policies.json')
  })
})

describe('registry client', () => {
  const calls: string[] = []
  const fakeFetch: Fetch = async (url) => {
    calls.push(url)
    const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data, arrayBuffer: async () => new ArrayBuffer(0) })
    if (url.includes('/api/-/search')) return json({ totalSize: 1, extensions: [{ namespace: 'Acme', name: 'demo', version: '2.0.0', displayName: 'Demo', description: 'D', files: { download: 'https://vsx.test/acme.vsix' }, downloadCount: 5 }] })
    if (url.endsWith('/api/acme/demo')) return json({ namespace: 'acme', name: 'demo', version: '2.0.0', files: { download: 'https://vsx.test/acme.vsix' } })
    return json({ error: 'not found' }, 404)
  }

  it('searches and looks up extensions', async () => {
    const found = await searchRegistry('https://vsx.test', 'demo', { fetch: fakeFetch })
    expect(calls[0]).toBe('https://vsx.test/api/-/search?query=demo&size=20&offset=0')
    expect(found).toEqual({ totalSize: 1, extensions: [{ id: 'acme.demo', namespace: 'Acme', name: 'demo', version: '2.0.0', displayName: 'Demo', description: 'D', downloadUrl: 'https://vsx.test/acme.vsix', downloadCount: 5 }] })
    expect(await getRegistryExtension('https://vsx.test', 'acme.demo', { fetch: fakeFetch })).toMatchObject({ id: 'acme.demo', version: '2.0.0' })
    expect(await getRegistryExtension('https://vsx.test', 'acme.missing', { fetch: fakeFetch })).toBeNull()
    await expect(getRegistryExtension('https://vsx.test', 'nodot', { fetch: fakeFetch })).rejects.toThrow('not an extension id')
  })

  it('downloads only from the registry or over https', () => {
    expect(isAllowedDownloadUrl('http://localhost:9/x.vsix', 'http://localhost:9')).toBe(true)
    expect(isAllowedDownloadUrl('https://cdn.example.com/x.vsix', 'http://localhost:9')).toBe(true)
    expect(isAllowedDownloadUrl('http://evil.example.com/x.vsix', 'https://open-vsx.org')).toBe(false)
    expect(isAllowedDownloadUrl('file:///etc/passwd', 'https://open-vsx.org')).toBe(false)
  })
})

describe('installing', () => {
  it('installs a .vsix, keeps its enabled state on update and removes the old version', () => {
    const first = installVsix(vsix(extensionFiles('1.0.0')), { source: 'vsix', dir })
    expect(first.folder).toBe('acme.demo-1.0.0')
    expect(existsSync(join(dir, 'acme.demo-1.0.0', 'out', 'ext.js'))).toBe(true)
    setExtensionEnabled('acme.demo', false, dir)
    const second = installVsix(vsix(extensionFiles('1.1.0')), { source: 'vsix', dir })
    expect(second.enabled).toBe(false)
    expect(existsSync(join(dir, 'acme.demo-1.0.0'))).toBe(false)
    expect(loadIndex(dir).extensions.map(e => `${e.id}@${e.version}`)).toEqual(['acme.demo@1.1.0'])
    // No staging folders left behind
    expect(readdirSync(dir).sort()).toEqual(['acme.demo-1.1.0', 'extensions.json'])
  })

  it('skips zip entries that leave the folder and rejects packages without a manifest', () => {
    const files = vsix({ ...extensionFiles(), '../escape.txt': 'x' })
    expect([...readVsix(files).keys()]).not.toContain('../escape.txt')
    expect(() => readVsix(zipSync({ 'extension/readme.md': strToU8('x') }))).toThrow('no extension/package.json')
    expect(() => readVsix(strToU8('not a zip'))).toThrow('not a valid .vsix')
  })

  it('applies the policy to installs', () => {
    expect(() => installVsix(vsix(extensionFiles()), { source: 'vsix', dir, policy: { installDisabled: true } })).toThrow('turned off installing')
    expect(() => installVsix(vsix(extensionFiles()), { source: 'vsix', dir, policy: { allowed: ['other'] } })).toThrow('does not allow the extension acme.demo')
    expect(() => installVsix(vsix(extensionFiles()), { source: 'vsix', dir, expectedId: 'acme.other' })).toThrow('not acme.other')
    // Installed before the policy: listed with the problem, and doesn't contribute
    installVsix(vsix(extensionFiles()), { source: 'vsix', dir })
    const listed = listInstalled(dir, { allowed: ['other'] })
    expect(listed[0]!.problem).toBe('Your organization does not allow this extension')
    expect(collectContributions(listed).languages).toEqual([])
  })

  it('copies an unpacked folder (VS Code) and uninstalls', () => {
    const source = join(root, 'vscode', 'acme.demo-1.0.0')
    for (const [path, content] of Object.entries(extensionFiles())) {
      mkdirSync(dirname(join(source, path)), { recursive: true })
      writeFileSync(join(source, path), content)
    }
    writeFileSync(join(source, '.vsixmanifest'), 'x')
    installFromFolder(source, { source: 'vscode', dir })
    expect(existsSync(join(dir, 'acme.demo-1.0.0', 'package.json'))).toBe(true)
    expect(existsSync(join(dir, 'acme.demo-1.0.0', '.vsixmanifest'))).toBe(false)
    expect(findVsCodeExtensions(join(root, 'nohome'))).toEqual([])
    uninstallExtension('acme.demo', dir)
    expect(existsSync(join(dir, 'acme.demo-1.0.0'))).toBe(false)
    expect(loadIndex(dir).extensions).toEqual([])
  })

  it('clears an uninstalled theme, while preserving a disabled theme', () => {
    installVsix(vsix(extensionFiles()), { source: 'vsix', dir })
    setEditorColorTheme('Acme Dark', dir)
    setExtensionEnabled('acme.demo', false, dir)
    expect(loadIndex(dir).colorTheme).toBe('Acme Dark')
    uninstallExtension('acme.demo', dir)
    expect(loadIndex(dir).colorTheme).toBeUndefined()
  })

  it('keeps a selected theme supplied by another installed extension', () => {
    installVsix(vsix(extensionFiles()), { source: 'vsix', dir })
    installVsix(vsix(extensionFiles('1.0.0', { name: 'other' })), { source: 'vsix', dir })
    setEditorColorTheme('Acme Dark', dir)
    uninstallExtension('acme.demo', dir)
    expect(loadIndex(dir).colorTheme).toBe('Acme Dark')
    expect(listInstalled(dir).map(item => item.id)).toEqual(['acme.other'])
  })

  it('finds VS Code extensions, newest version first', () => {
    const home = join(root, 'home')
    for (const version of ['1.0.0', '1.10.0', '1.9.0']) {
      const folder = join(home, '.vscode', 'extensions', `acme.demo-${version}`)
      for (const [path, content] of Object.entries(extensionFiles(version))) {
        mkdirSync(dirname(join(folder, path)), { recursive: true })
        writeFileSync(join(folder, path), content)
      }
    }
    expect(findVsCodeExtensions(home)).toMatchObject([{ id: 'acme.demo', version: '1.10.0', editor: 'VS Code', displayName: 'Acme Demo' }])
    expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0)
  })

  it('installs from the registry under the policy', async () => {
    const bytes = vsix(extensionFiles('2.0.0'))
    const fakeFetch: Fetch = async (url) => ({
      ok: true, status: 200,
      json: async () => (url.endsWith('/api/acme/demo') ? { namespace: 'acme', name: 'demo', version: '2.0.0', files: { download: 'http://vsx.local/acme.vsix' } } : {}),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    })
    const installed = await installFromRegistry('acme.demo', { policy: { registryUrl: 'http://vsx.local', sources: ['test'] }, dir, fetch: fakeFetch })
    expect(installed).toMatchObject({ id: 'acme.demo', version: '2.0.0', source: 'registry', registryUrl: 'http://vsx.local' })
    await expect(installFromRegistry('acme.demo', { policy: { installDisabled: true, sources: [] }, dir, fetch: fakeFetch })).rejects.toThrow('turned off')
  })

  it('keeps the registry, configuration and color theme choices', () => {
    expect(effectiveRegistryUrl({}, dir)).toBe('https://open-vsx.org')
    setUserRegistryUrl('https://mine.example.com', dir)
    expect(effectiveRegistryUrl({}, dir)).toBe('https://mine.example.com')
    expect(effectiveRegistryUrl({ registryUrl: 'https://corp.example.com' }, dir)).toBe('https://corp.example.com')
    expect(setExtensionConfiguration('acme.level', 5, dir)).toEqual({ 'acme.level': 5 })
    setEditorColorTheme('Acme Dark', dir)
    expect(loadIndex(dir)).toMatchObject({ registryUrl: 'https://mine.example.com', configuration: { 'acme.level': 5 }, colorTheme: 'Acme Dark' })
  })

  it('removes folders an interrupted install left behind', () => {
    installVsix(vsix(extensionFiles()), { source: 'vsix', dir })
    mkdirSync(join(dir, '.staging-acme.demo-9-1'))
    cleanUpStrayFolders(dir)
    expect(readdirSync(dir).sort()).toEqual(['acme.demo-1.0.0', 'extensions.json'])
  })
})

describe('contributions', () => {
  it('collects languages, grammars, themes, snippets, commands and keybindings of enabled extensions', () => {
    installVsix(vsix(extensionFiles()), { source: 'vsix', dir })
    const installed = listInstalled(dir)
    const contributions = collectContributions(installed, 'darwin')
    expect(contributions.languages).toEqual([{
      extensionId: 'acme.demo', id: 'acme', extensions: ['.acme'], filenames: [], aliases: ['Acme'], mimetypes: [],
      configuration: { comments: { lineComment: '//' }, brackets: [['{', '}']] },
    }])
    expect(contributions.grammars).toEqual([{ extensionId: 'acme.demo', language: 'acme', scopeName: 'source.acme', path: 'syntaxes/acme.json' }])
    expect(contributions.themes).toEqual([{ extensionId: 'acme.demo', label: 'Acme Dark', uiTheme: 'vs-dark' }])
    expect(contributions.snippets).toEqual([
      { extensionId: 'acme.demo', name: 'Log', prefixes: ['log', 'lg'], body: 'print($1)\n$0', language: 'acme', description: 'Print' },
    ])
    expect(contributions.commands).toEqual([{ extensionId: 'acme.demo', command: 'acme.run', title: 'Run', category: 'Acme' }])
    expect(contributions.keybindings).toEqual([{ extensionId: 'acme.demo', command: 'acme.run', key: 'cmd+r', when: 'editorTextFocus' }])
    expect(configurationDefaults(installed)).toEqual({ 'acme.level': 3, 'acme.name': 'x' })
    expect(readGrammarFile(installed, 'source.acme')?.content).toContain('source.acme')
    expect(readGrammarFile(installed, 'source.none')).toBeNull()

    setExtensionEnabled('acme.demo', false, dir)
    expect(collectContributions(listInstalled(dir)).commands).toEqual([])
  })

  it('loads a theme with its include as a Monaco theme', () => {
    installVsix(vsix(extensionFiles()), { source: 'vsix', dir })
    const theme = loadMonacoTheme(listInstalled(dir), 'Acme Dark')
    expect(theme).toEqual({
      base: 'vs-dark',
      inherit: true,
      colors: { 'editor.foreground': '#eeeeee', 'editor.background': '#112233' },
      rules: [{ token: 'comment', foreground: '00ff00', fontStyle: 'italic' }, { token: 'keyword', foreground: 'ff0000' }],
    })
    expect(loadMonacoTheme(listInstalled(dir), 'Nope')).toBeNull()
  })

  it('keeps file reads inside the extension folder', () => {
    installVsix(vsix(extensionFiles()), { source: 'vsix', dir })
    const path = join(dir, 'acme.demo-1.0.0')
    expect(resolveInExtension(path, 'lang.json')).toBe(join(path, 'lang.json'))
    expect(resolveInExtension(path, '../extensions.json')).toBeNull()
    expect(readFileSync(resolveInExtension(path, 'snippets.json')!, 'utf-8')).toContain('Log')
  })
})

describe('conversions', () => {
  it('reads snippets with scopes and filters them by language', () => {
    const snippets = parseSnippetFile({ A: { prefix: 'a', body: 'x', scope: 'js, ts' }, B: { prefix: 'b', body: ['1', '2'] }, Bad: { body: 'no prefix' } }, 'e')
    expect(snippets.map(s => `${s.name}:${s.language ?? '*'}`)).toEqual(['A:js', 'A:ts', 'B:*'])
    expect(snippetsForLanguage(snippets, 'ts').map(s => s.name)).toEqual(['A', 'B'])
  })

  it('converts colors and token rules', () => {
    expect(normalizeColor('#abc')).toBe('#aabbcc')
    expect(normalizeColor('#AABBCC80')).toBe('#aabbcc80')
    expect(normalizeColor('red')).toBeUndefined()
    const theme = toMonacoTheme({ colors: {}, tokenColors: [{ settings: { foreground: '#fff', background: '#000' } }, { scope: 'meta.tag string, keyword', settings: { foreground: '#f00', fontStyle: 'bold underline' } }] }, 'vs')
    expect(theme.colors).toEqual({ 'editor.foreground': '#ffffff', 'editor.background': '#000000' })
    expect(theme.rules).toEqual([
      { token: '', foreground: 'ffffff', background: '000000' },
      { token: 'string', foreground: 'ff0000', fontStyle: 'bold underline' },
      { token: 'keyword', foreground: 'ff0000', fontStyle: 'bold underline' },
    ])
  })

  it('converts language-configuration.json', () => {
    const config = toMonacoLanguageConfiguration({
      comments: { lineComment: '#', blockComment: ['/*', '*/'] },
      brackets: [['(', ')'], ['bad']],
      autoClosingPairs: [['"', '"'], { open: '{', close: '}', notIn: ['string'] }],
      wordPattern: { pattern: '[a-z]+', flags: 'iz' },
      indentationRules: { increaseIndentPattern: '\\{$', decreaseIndentPattern: '^\\}' },
      folding: { markers: { start: '^#region', end: '^#endregion' } },
      onEnterRules: [{ beforeText: '^\\s*#', action: { indent: 'none', appendText: '# ' } }, { beforeText: '(', action: { indent: 'indent' } }],
    })
    expect(config.comments).toEqual({ lineComment: '#', blockComment: ['/*', '*/'] })
    expect(config.brackets).toEqual([['(', ')']])
    expect(config.autoClosingPairs).toEqual([{ open: '"', close: '"' }, { open: '{', close: '}', notIn: ['string'] }])
    expect(config.wordPattern?.flags).toBe('i')
    expect(config.indentationRules?.increaseIndentPattern.test('x {')).toBe(true)
    expect(config.folding?.markers?.start.test('#region a')).toBe(true)
    // The second rule's pattern is invalid and is left out
    expect(config.onEnterRules).toEqual([{ beforeText: /^\s*#/, action: { indentAction: 0, appendText: '# ' } }])
  })
})
