/**
 * Extensions in the code editor (#67). Applies what installed extensions contribute:
 * - languages (file extensions, names, language-configuration.json) and TextMate grammars, which
 *   tokenize with vscode-textmate + Oniguruma, so the theme's scope rules color them;
 * - color themes (the one chosen on Settings > Extensions);
 * - snippets, as completions;
 * - commands in the editor's command palette (F1), with their keybindings; they run in the
 *   extension host against a snapshot of the editor, and the edits they make are applied here;
 * - completion, hover, formatting and definition providers registered by running extensions.
 *
 * Opening a file of a language activates the extensions waiting for it (onLanguage:<id>).
 */

import { toast } from 'sonner'
import type * as TextMate from 'vscode-textmate'
import type {
  CommandResult, ContributedGrammar, ContributedKeybinding, DocumentSnapshot, EditorSnapshot, ExtensionContributions,
  MonacoThemeData, RegisteredProvider, SnapshotTextEdit,
} from '@nexgile/shared/extensions'
import { COMPLETION_KIND_NAMES, snippetsForLanguage, toMonacoLanguageConfiguration } from '@nexgile/shared/extensions'
import { setEditorRequestHandler } from '@/lib/extensions'
import { monaco, setExtensionTheme } from './monaco'
import { vscodeKeyToMonaco } from './monaco-keybindings'
import { fileModels } from './file-models'

export const EXTENSION_THEME_NAME = 'nexgile-extension-theme'

type Disposable = { dispose(): void }

const api = () => (typeof window !== 'undefined' ? window.electronAPI : undefined)

let started = false
let current: ExtensionContributions | null = null
let readyResolve: () => void = () => {}
const ready = new Promise<void>((resolve) => { readyResolve = resolve })
/** Registrations for the current contributions, replaced when they change. */
let contributionDisposables: Disposable[] = []
const providerDisposables = new Map<number, Disposable>()
const registeredLanguages = new Set<string>()
let appliedThemeKey = ''
let lastEditor: monaco.editor.ICodeEditor | null = null
const activatedLanguages = new Set<string>()

// ── Positions ────────────────────────────────────────────────────────────────

function toMonacoRange(range: SnapshotTextEdit['range']): monaco.IRange {
  return { startLineNumber: range.start.line + 1, startColumn: range.start.character + 1, endLineNumber: range.end.line + 1, endColumn: range.end.character + 1 }
}

function documentSnapshot(model: monaco.editor.ITextModel): DocumentSnapshot {
  return { uri: model.uri.toString(), languageId: model.getLanguageId(), version: model.getVersionId(), text: model.getValue() }
}

function editorSnapshot(editor: monaco.editor.ICodeEditor): EditorSnapshot | undefined {
  const model = editor.getModel()
  if (!model) return undefined
  const options = model.getOptions()
  return {
    document: documentSnapshot(model),
    selections: (editor.getSelections() ?? []).map(s => ({
      anchor: { line: s.selectionStartLineNumber - 1, character: s.selectionStartColumn - 1 },
      active: { line: s.positionLineNumber - 1, character: s.positionColumn - 1 },
    })),
    options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
  }
}

function applyEdits(model: monaco.editor.ITextModel, edits: SnapshotTextEdit[], editor?: monaco.editor.ICodeEditor | null): void {
  if (edits.length === 0) return
  const operations = edits.map(edit => ({ range: toMonacoRange(edit.range), text: edit.newText, forceMoveMarkers: true }))
  if (editor && editor.getModel() === model) {
    editor.pushUndoStop()
    editor.executeEdits('extension', operations)
    editor.pushUndoStop()
  } else {
    model.pushEditOperations([], operations, () => null)
  }
}

// ── Commands ─────────────────────────────────────────────────────────────────

/** Runs an extension command against an editor, applying the edits and selections it returns. */
export async function runExtensionCommand(command: string, editor: monaco.editor.ICodeEditor | null, args: unknown[] = []): Promise<unknown> {
  const electron = api()
  if (!electron?.executeExtensionCommand) return undefined
  const snapshot = editor ? editorSnapshot(editor) : undefined
  let result: CommandResult
  try {
    result = await electron.executeExtensionCommand(command, args, snapshot)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return undefined
  }
  const model = editor?.getModel()
  for (const batch of result.edits) {
    const target = model && model.uri.toString() === batch.uri ? model : monaco.editor.getModel(monaco.Uri.parse(batch.uri))
    if (target && !target.isDisposed()) applyEdits(target, batch.edits, editor)
  }
  if (editor && result.selections?.length) {
    editor.setSelections(result.selections.map(s => new monaco.Selection(s.anchor.line + 1, s.anchor.character + 1, s.active.line + 1, s.active.character + 1)))
  }
  return result.result
}

let commandActions: monaco.editor.IActionDescriptor[] = []
const editorActions = new Map<monaco.editor.ICodeEditor, Disposable[]>()

function addCommandActions(editor: monaco.editor.ICodeEditor): void {
  for (const action of editorActions.get(editor) ?? []) action.dispose()
  // Diff editors' inner editors can't take actions
  if (!('addAction' in editor)) return
  const standalone = editor as monaco.editor.IStandaloneCodeEditor
  editorActions.set(editor, commandActions.map(action => standalone.addAction(action)))
}

function registerCommands(contributions: ExtensionContributions): Disposable[] {
  const disposables: Disposable[] = []
  const bindings = new Map<string, ContributedKeybinding[]>()
  for (const binding of contributions.keybindings) {
    const list = bindings.get(binding.command) ?? []
    list.push(binding)
    bindings.set(binding.command, list)
  }
  // The command palette (F1) lists each editor's own actions, so every editor gets one per command
  const seen = new Set<string>()
  const actions: monaco.editor.IActionDescriptor[] = []
  for (const command of contributions.commands) {
    if (seen.has(command.command)) continue
    seen.add(command.command)
    const keys = bindings.get(command.command) ?? []
    const keybindings = keys.map(b => vscodeKeyToMonaco(b.key)).filter((k): k is number => typeof k === 'number' && k !== 0)
    const when = keys.find(b => b.when)?.when
    actions.push({
      id: command.command,
      label: command.category ? `${command.category}: ${command.title}` : command.title,
      ...(keybindings.length ? { keybindings } : {}),
      ...(when ? { keybindingContext: when } : {}),
      run: editor => { void runExtensionCommand(command.command, editor) },
    })
    bindings.delete(command.command)
  }
  commandActions = actions
  for (const editor of monaco.editor.getEditors()) addCommandActions(editor)
  disposables.push({
    dispose: () => {
      commandActions = []
      for (const list of editorActions.values()) for (const action of list) action.dispose()
      editorActions.clear()
    },
  })
  // Keybindings for commands not listed in contributes.commands, or with arguments
  const rules: monaco.editor.IKeybindingRule[] = []
  for (const [command, list] of bindings) {
    disposables.push(monaco.editor.registerCommand(command, (_accessor, ...args: unknown[]) => {
      void runExtensionCommand(command, lastEditor, args)
    }))
    for (const binding of list) {
      const keybinding = vscodeKeyToMonaco(binding.key)
      if (!keybinding) continue
      rules.push({ keybinding, command, ...(binding.when ? { when: binding.when } : {}), ...(binding.args !== undefined ? { commandArgs: binding.args } : {}) })
    }
  }
  if (rules.length) disposables.push(monaco.editor.addKeybindingRules(rules))
  return disposables
}

// ── Languages and grammars ───────────────────────────────────────────────────

function registerLanguages(contributions: ExtensionContributions): Disposable[] {
  const disposables: Disposable[] = []
  for (const language of contributions.languages) {
    // Monaco can't unregister a language; registering again adds the file extensions and names
    if (!registeredLanguages.has(`${language.extensionId}:${language.id}`)) {
      registeredLanguages.add(`${language.extensionId}:${language.id}`)
      monaco.languages.register({
        id: language.id,
        ...(language.extensions.length ? { extensions: language.extensions } : {}),
        ...(language.filenames.length ? { filenames: language.filenames } : {}),
        ...(language.aliases.length ? { aliases: language.aliases } : {}),
        ...(language.mimetypes.length ? { mimetypes: language.mimetypes } : {}),
        ...(language.firstLine ? { firstLine: language.firstLine } : {}),
      })
    }
    if (language.configuration) {
      disposables.push(monaco.languages.setLanguageConfiguration(language.id, toMonacoLanguageConfiguration(language.configuration) as monaco.languages.LanguageConfiguration))
    }
  }
  return disposables
}

let onigLoaded: Promise<TextMate.IOnigLib> | null = null

async function loadOniguruma(): Promise<TextMate.IOnigLib> {
  if (!onigLoaded) {
    onigLoaded = (async () => {
      const [oniguruma, { default: wasmUrl }] = await Promise.all([
        import('vscode-oniguruma'),
        import('vscode-oniguruma/release/onig.wasm?url'),
      ])
      const response = await fetch(wasmUrl)
      await oniguruma.loadWASM(await response.arrayBuffer())
      return {
        createOnigScanner: (patterns: string[]) => oniguruma.createOnigScanner(patterns),
        createOnigString: (text: string) => oniguruma.createOnigString(text),
      }
    })()
  }
  return onigLoaded
}

class TokenizerState implements monaco.languages.IState {
  constructor(readonly ruleStack: TextMate.StateStack) {}
  clone(): TokenizerState { return new TokenizerState(this.ruleStack.clone()) }
  equals(other: monaco.languages.IState): boolean {
    return other instanceof TokenizerState && other.ruleStack.equals(this.ruleStack)
  }
}

function registerGrammars(grammars: ContributedGrammar[]): Disposable[] {
  if (grammars.length === 0) return []
  const textmate = import('vscode-textmate')
  const byScope = new Map(grammars.map(grammar => [grammar.scopeName, grammar]))
  let registry: Promise<TextMate.Registry> | null = null
  const getRegistry = () => {
    registry ??= textmate.then(({ Registry, parseRawGrammar }) => new Registry({
      onigLib: loadOniguruma(),
      loadGrammar: async (scopeName) => {
        if (!byScope.has(scopeName)) return null
        const file = await api()?.readExtensionGrammar(scopeName)
        return file ? parseRawGrammar(file.content, file.path) : null
      },
      getInjections: (scopeName) => grammars.filter(g => g.injectTo?.includes(scopeName)).map(g => g.scopeName),
    }))
    return registry
  }
  const disposables: Disposable[] = []
  for (const grammar of grammars) {
    if (!grammar.language) continue
    disposables.push(monaco.languages.registerTokensProviderFactory(grammar.language, {
      create: async (): Promise<monaco.languages.TokensProvider> => {
        const { INITIAL } = await textmate
        const loaded = await (await getRegistry()).loadGrammar(grammar.scopeName)
        if (!loaded) throw new Error(`The grammar ${grammar.scopeName} could not be loaded`)
        return {
          getInitialState: () => new TokenizerState(INITIAL),
          tokenize: (line, state) => {
            const result = loaded.tokenizeLine(line, (state as TokenizerState).ruleStack, 500)
            return {
              // The innermost scope names the token; the theme's rules match it by prefix
              tokens: result.tokens.map(token => ({ startIndex: token.startIndex, scopes: token.scopes[token.scopes.length - 1] ?? '' })),
              endState: new TokenizerState(result.ruleStack),
            }
          },
        }
      },
    }))
  }
  return disposables
}

// ── Snippets ─────────────────────────────────────────────────────────────────

function registerSnippets(contributions: ExtensionContributions): Disposable[] {
  if (contributions.snippets.length === 0) return []
  const languages = new Set(contributions.snippets.map(s => s.language ?? '*'))
  return [...languages].map(language => monaco.languages.registerCompletionItemProvider(language, {
    provideCompletionItems: (model, position) => {
      const word = model.getWordUntilPosition(position)
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn }
      const snippets = snippetsForLanguage(current?.snippets ?? [], model.getLanguageId()).filter(s => (s.language ?? '*') === language)
      return {
        suggestions: snippets.flatMap(snippet => snippet.prefixes.map(prefix => ({
          label: { label: prefix, description: snippet.name },
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: snippet.body,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: snippet.description ? `${snippet.description}\n\n${snippet.body}` : snippet.body,
          detail: snippet.name,
          range,
        }))),
      }
    },
  }))
}

// ── Providers from running extensions ────────────────────────────────────────

function toLanguageSelector(selector: unknown): monaco.languages.LanguageSelector {
  if (typeof selector === 'string') return selector
  if (Array.isArray(selector)) return selector.map(toLanguageSelector).flat() as monaco.languages.LanguageSelector
  if (selector && typeof selector === 'object') {
    const filter = selector as { language?: unknown; scheme?: unknown; pattern?: unknown }
    const pattern = typeof filter.pattern === 'string' ? filter.pattern : (filter.pattern as { pattern?: unknown })?.pattern
    return {
      ...(typeof filter.language === 'string' ? { language: filter.language } : {}),
      ...(typeof filter.scheme === 'string' ? { scheme: filter.scheme } : {}),
      ...(typeof pattern === 'string' ? { pattern } : {}),
    }
  }
  return []
}

function completionKind(kind: unknown): monaco.languages.CompletionItemKind {
  const name = typeof kind === 'number' ? COMPLETION_KIND_NAMES[kind] : undefined
  return name ? monaco.languages.CompletionItemKind[name] : monaco.languages.CompletionItemKind.Property
}

interface WireCompletionItem {
  label: string
  labelDetail?: string
  labelDescription?: string
  kind?: number
  detail?: string
  documentation?: string
  insertText?: string | { snippet: string }
  range?: SnapshotTextEdit['range'] | { inserting: SnapshotTextEdit['range']; replacing: SnapshotTextEdit['range'] }
  sortText?: string
  filterText?: string
  preselect?: boolean
  commitCharacters?: string[]
  tags?: number[]
  additionalTextEdits?: SnapshotTextEdit[]
}

function registerProvider(provider: RegisteredProvider): Disposable {
  const selector = toLanguageSelector(provider.selector)
  const electron = api()
  const provide = (...params: unknown[]) => electron!.provideExtensionFeature(provider.kind, provider.handle, ...params)
  const position = (p: monaco.Position) => ({ line: p.lineNumber - 1, character: p.column - 1 })
  switch (provider.kind) {
    case 'completion':
      return monaco.languages.registerCompletionItemProvider(selector, {
        ...(provider.triggerCharacters?.length ? { triggerCharacters: provider.triggerCharacters } : {}),
        provideCompletionItems: async (model, at, context) => {
          const result = await provide(documentSnapshot(model), position(at), {
            triggerKind: context.triggerKind,
            ...(context.triggerCharacter ? { triggerCharacter: context.triggerCharacter } : {}),
          }) as { items: WireCompletionItem[]; isIncomplete: boolean } | null
          if (!result) return { suggestions: [] }
          const word = model.getWordUntilPosition(at)
          const defaultRange = { startLineNumber: at.lineNumber, endLineNumber: at.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn }
          return {
            incomplete: result.isIncomplete,
            suggestions: result.items.map((item): monaco.languages.CompletionItem => {
              const snippet = typeof item.insertText === 'object' ? item.insertText.snippet : undefined
              const range = !item.range ? defaultRange
                : 'inserting' in item.range ? { insert: toMonacoRange(item.range.inserting), replace: toMonacoRange(item.range.replacing) }
                  : toMonacoRange(item.range)
              return {
                label: item.labelDetail || item.labelDescription ? { label: item.label, ...(item.labelDetail ? { detail: item.labelDetail } : {}), ...(item.labelDescription ? { description: item.labelDescription } : {}) } : item.label,
                kind: completionKind(item.kind),
                insertText: snippet ?? (typeof item.insertText === 'string' ? item.insertText : item.label),
                ...(snippet !== undefined ? { insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet } : {}),
                range,
                ...(item.detail ? { detail: item.detail } : {}),
                ...(item.documentation ? { documentation: { value: item.documentation } } : {}),
                ...(item.sortText ? { sortText: item.sortText } : {}),
                ...(item.filterText ? { filterText: item.filterText } : {}),
                ...(item.preselect ? { preselect: true } : {}),
                ...(item.commitCharacters ? { commitCharacters: item.commitCharacters } : {}),
                ...(item.tags?.includes(1) ? { tags: [monaco.languages.CompletionItemTag.Deprecated] } : {}),
                ...(item.additionalTextEdits ? { additionalTextEdits: item.additionalTextEdits.map(e => ({ range: toMonacoRange(e.range), text: e.newText })) } : {}),
              }
            }),
          }
        },
      })
    case 'hover':
      return monaco.languages.registerHoverProvider(selector, {
        provideHover: async (model, at) => {
          const result = await provide(documentSnapshot(model), position(at)) as { contents: string[]; range?: SnapshotTextEdit['range'] } | null
          if (!result || result.contents.length === 0) return null
          return { contents: result.contents.map(value => ({ value })), ...(result.range ? { range: toMonacoRange(result.range) } : {}) }
        },
      })
    case 'formatting':
      return monaco.languages.registerDocumentFormattingEditProvider(selector, {
        displayName: provider.extensionId,
        provideDocumentFormattingEdits: async (model, options) => {
          const edits = await provide(documentSnapshot(model), { tabSize: options.tabSize, insertSpaces: options.insertSpaces }) as SnapshotTextEdit[] | null
          return (edits ?? []).map(edit => ({ range: toMonacoRange(edit.range), text: edit.newText }))
        },
      })
    case 'definition':
      return monaco.languages.registerDefinitionProvider(selector, {
        provideDefinition: async (model, at) => {
          const locations = await provide(documentSnapshot(model), position(at)) as Array<{ uri: string; range: SnapshotTextEdit['range'] }> | null
          return (locations ?? []).map(location => ({ uri: monaco.Uri.parse(location.uri), range: toMonacoRange(location.range) }))
        },
      })
  }
}

function syncProviders(providers: RegisteredProvider[]): void {
  const wanted = new Map(providers.map(p => [p.handle, p]))
  for (const [handle, disposable] of providerDisposables) {
    if (!wanted.has(handle)) {
      disposable.dispose()
      providerDisposables.delete(handle)
    }
  }
  for (const provider of providers) {
    if (!providerDisposables.has(provider.handle)) providerDisposables.set(provider.handle, registerProvider(provider))
  }
}

// ── Themes ───────────────────────────────────────────────────────────────────

async function applyTheme(label: string | undefined): Promise<void> {
  let theme: MonacoThemeData | null = null
  if (label) {
    try {
      theme = await api()?.getExtensionTheme(label) ?? null
    } catch (error) {
      console.warn('[extensions] Could not load the theme:', error)
    }
  }
  if (theme) monaco.editor.defineTheme(EXTENSION_THEME_NAME, theme as monaco.editor.IStandaloneThemeData)
  setExtensionTheme(theme ? EXTENSION_THEME_NAME : null)
}

// ── Activation and editor requests ───────────────────────────────────────────

function activateLanguage(languageId: string): void {
  if (activatedLanguages.has(languageId)) return
  activatedLanguages.add(languageId)
  void api()?.activateExtensions?.(`onLanguage:${languageId}`)?.catch(() => {})
}

function watchModels(): void {
  for (const model of monaco.editor.getModels()) activateLanguage(model.getLanguageId())
  monaco.editor.onDidCreateModel((model) => {
    activateLanguage(model.getLanguageId())
    model.onDidChangeLanguage(event => activateLanguage(event.newLanguage))
  })
  const track = (editor: monaco.editor.ICodeEditor) => {
    lastEditor ??= editor
    editor.onDidFocusEditorText(() => { lastEditor = editor })
    editor.onDidDispose(() => {
      if (lastEditor === editor) lastEditor = null
      editorActions.delete(editor)
    })
  }
  for (const editor of monaco.editor.getEditors()) track(editor)
  monaco.editor.onDidCreateEditor((editor) => {
    track(editor)
    // Its model and widgets are set up after this event
    queueMicrotask(() => addCommandActions(editor))
  })
  setEditorRequestHandler({
    runCommand: async (command, args) => {
      const editor = lastEditor
      if (!editor) return undefined
      const action = editor.getAction(command)
      if (action) {
        await action.run(args[0])
        return undefined
      }
      editor.trigger('extension', command, args[0])
      return undefined
    },
    applyEdit: (uri, edits) => {
      const model = monaco.editor.getModel(monaco.Uri.parse(uri))
      if (!model || model.isDisposed()) return false
      applyEdits(model, edits, lastEditor)
      return true
    },
  })
}

function apply(contributions: ExtensionContributions): void {
  const previous = current
  current = contributions
  const structural = (c: ExtensionContributions | null) => c && JSON.stringify([c.languages, c.grammars, c.snippets.length, c.commands, c.keybindings])
  if (!previous || structural(previous) !== structural(contributions)) {
    for (const disposable of contributionDisposables) disposable.dispose()
    contributionDisposables = [
      ...registerLanguages(contributions),
      ...registerGrammars(contributions.grammars),
      ...registerSnippets(contributions),
      ...registerCommands(contributions),
    ]
    // Files opened before their language was registered get it now
    fileModels.refreshLanguages()
    // A grammar registered for a language already open re-tokenizes those files
    for (const model of monaco.editor.getModels()) {
      if (contributions.grammars.some(g => g.language === model.getLanguageId())) monaco.editor.setModelLanguage(model, model.getLanguageId())
    }
  }
  syncProviders(contributions.providers)
  // Re-read the theme when it changes or extensions were installed / removed (its file may be new)
  const themeKey = `${contributions.colorTheme ?? ''}|${contributions.themes.map(t => `${t.extensionId}:${t.label}`).join(',')}`
  if (themeKey !== appliedThemeKey) {
    appliedThemeKey = themeKey
    void applyTheme(contributions.colorTheme)
  }
}

/** Loads the contributions once per window and keeps them current. */
export function startExtensionRuntime(): Promise<void> {
  if (started) return ready
  started = true
  const electron = api()
  if (!electron?.getExtensionContributions) {
    readyResolve()
    return ready
  }
  watchModels()
  electron.onExtensionContributionsChanged?.((next) => { if (next) apply(next) })
  electron.getExtensionContributions()
    .then(apply)
    .catch((error: unknown) => console.warn('[extensions] Could not load extension contributions:', error))
    .finally(() => readyResolve())
  return ready
}

/** Resolves once the first contributions are applied (languages registered). */
export function extensionRuntimeReady(): Promise<void> {
  return ready
}
