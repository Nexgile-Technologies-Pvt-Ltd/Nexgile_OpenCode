/**
 * A small VS Code extension for tests (#67): a language with a TextMate grammar, a color theme,
 * snippets, a setting, commands (one bound to a key), and completion / hover / formatting
 * providers, run in the extension host. Unit tests and the e2e test use it, as files or as a .vsix.
 */

import { zipSync, strToU8 } from 'fflate'

export const DEMO_ID = 'nexgile-test.demo-language'

export function demoExtensionFiles(version = '1.0.0', options: { publisher?: string; name?: string } = {}): Record<string, string> {
  const publisher = options.publisher ?? 'nexgile-test'
  const name = options.name ?? 'demo-language'
  const packageJson = {
    name,
    publisher,
    displayName: '%displayName%',
    description: 'Demo language for tests',
    version,
    engines: { vscode: '^1.80.0' },
    main: './out/extension.js',
    activationEvents: ['onLanguage:nxdemo'],
    categories: ['Programming Languages'],
    contributes: {
      languages: [{ id: 'nxdemo', aliases: ['Nexgile Demo'], extensions: ['.nxdemo'], configuration: './language-configuration.json' }],
      grammars: [{ language: 'nxdemo', scopeName: 'source.nxdemo', path: './syntaxes/nxdemo.tmLanguage.json' }],
      themes: [{ label: 'Demo Midnight', uiTheme: 'vs-dark', path: './themes/midnight.json' }],
      snippets: [{ language: 'nxdemo', path: './snippets/nxdemo.json' }],
      commands: [
        { command: 'demo.hello', title: 'Say Hello', category: 'Demo' },
        { command: 'demo.upper', title: 'Upper-case Selection', category: 'Demo' },
        { command: 'demo.pick', title: 'Insert a Word', category: 'Demo' },
        { command: 'demo.count', title: 'Count Activations', category: 'Demo' },
      ],
      keybindings: [{ command: 'demo.upper', key: 'ctrl+alt+u', mac: 'cmd+alt+u', when: 'editorTextFocus' }],
      configuration: { title: 'Demo', properties: { 'demo.greeting': { type: 'string', default: 'Nexgile', description: 'Who says hello' } } },
    },
  }
  const extension = `
const vscode = require('vscode')

function activate(context) {
  const count = (context.globalState.get('activations') || 0) + 1
  context.globalState.update('activations', count)
  const output = vscode.window.createOutputChannel('Demo')
  output.appendLine('Demo activated ' + count + ' time(s)')

  context.subscriptions.push(
    vscode.commands.registerCommand('demo.hello', async () => {
      const greeting = vscode.workspace.getConfiguration('demo').get('greeting')
      const answer = await vscode.window.showInformationMessage('Hello from ' + greeting + '!', 'Insert', 'Close')
      const editor = vscode.window.activeTextEditor
      if (answer === 'Insert' && editor) {
        await editor.edit(edit => edit.insert(editor.selection.active, 'hello ' + greeting))
      }
      return greeting
    }),
    vscode.commands.registerTextEditorCommand('demo.upper', (editor, edit) => {
      const selection = editor.selection
      const range = selection.isEmpty ? new vscode.Range(0, 0, editor.document.lineCount, 0) : selection
      edit.replace(editor.document.validateRange(range), editor.document.getText(range).toUpperCase())
    }),
    vscode.commands.registerCommand('demo.pick', async () => {
      const word = await vscode.window.showQuickPick(['alpha', 'beta', 'gamma'], { placeHolder: 'Pick a word' })
      const editor = vscode.window.activeTextEditor
      if (word && editor) await editor.edit(edit => edit.insert(editor.selection.active, word))
      return word
    }),
    vscode.commands.registerCommand('demo.count', () => {
      vscode.window.showInformationMessage('Activated ' + count + ' time(s)')
      return count
    }),
    vscode.languages.registerCompletionItemProvider('nxdemo', {
      provideCompletionItems(document, position) {
        const item = new vscode.CompletionItem('nexgileDemoWord', vscode.CompletionItemKind.Keyword)
        item.detail = 'From the demo extension'
        item.insertText = new vscode.SnippetString('nexgileDemoWord(\${1:arg})')
        const line = document.lineAt(position.line).text
        return [item, new vscode.CompletionItem('line has ' + line.length + ' chars', vscode.CompletionItemKind.Text)]
      },
    }, '.'),
    vscode.languages.registerHoverProvider({ language: 'nxdemo' }, {
      provideHover(document, position) {
        const range = document.getWordRangeAtPosition(position)
        if (!range) return null
        return new vscode.Hover(new vscode.MarkdownString('**Demo hover**: ' + document.getText(range)), range)
      },
    }),
    vscode.languages.registerDocumentFormattingEditProvider('nxdemo', {
      provideDocumentFormattingEdits(document) {
        const edits = []
        for (let i = 0; i < document.lineCount; i++) {
          const line = document.lineAt(i)
          const formatted = line.text.replace(/\\s+$/, '').replace(/ {2,}/g, ' ')
          if (formatted !== line.text) edits.push(vscode.TextEdit.replace(line.range, formatted))
        }
        return edits
      },
    }),
  )
  return { greet: () => 'hi' }
}

function deactivate() {}

module.exports = { activate, deactivate }
`
  const grammar = {
    scopeName: 'source.nxdemo',
    patterns: [
      { name: 'comment.line.number-sign.nxdemo', match: '#.*$' },
      { name: 'keyword.control.nxdemo', match: '\\b(let|print)\\b' },
      { name: 'string.quoted.double.nxdemo', begin: '"', end: '"' },
      { name: 'constant.numeric.nxdemo', match: '\\b\\d+\\b' },
    ],
  }
  const theme = {
    name: 'Demo Midnight',
    type: 'dark',
    include: './base.json',
    colors: { 'editor.background': '#101020' },
    tokenColors: [{ scope: 'keyword.control', settings: { foreground: '#ff0088', fontStyle: 'bold' } }],
  }
  const baseTheme = {
    colors: { 'editor.foreground': '#ddd', 'editor.background': '#000000' },
    tokenColors: [{ scope: ['comment', 'string'], settings: { foreground: '#00cc66' } }],
  }
  return {
    'package.json': JSON.stringify(packageJson, null, 2),
    'package.nls.json': JSON.stringify({ displayName: 'Demo Language' }),
    'out/extension.js': extension,
    'language-configuration.json': `{
      // JSONC, as VS Code allows
      "comments": { "lineComment": "#" },
      "brackets": [["(", ")"], ["[", "]"]],
      "autoClosingPairs": [{ "open": "(", "close": ")" }, { "open": "\\"", "close": "\\"" }],
    }`,
    'syntaxes/nxdemo.tmLanguage.json': JSON.stringify(grammar),
    'themes/midnight.json': JSON.stringify(theme),
    'themes/base.json': JSON.stringify(baseTheme),
    'snippets/nxdemo.json': JSON.stringify({ Greet: { prefix: 'greet', body: ['print "Hello, ${1:world}"', '$0'], description: 'Print a greeting' } }),
  }
}

/** The extension as a .vsix package (a zip with the files under extension/). */
export function demoVsix(version = '1.0.0', options: { publisher?: string; name?: string } = {}): Uint8Array {
  const entries: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>'),
    'extension.vsixmanifest': strToU8('<?xml version="1.0" encoding="utf-8"?><PackageManifest Version="2.0.0"></PackageManifest>'),
  }
  for (const [path, content] of Object.entries(demoExtensionFiles(version, options))) entries[`extension/${path}`] = strToU8(content)
  return zipSync(entries)
}
