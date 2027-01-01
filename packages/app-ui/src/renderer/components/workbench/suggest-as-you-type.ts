/**
 * Grey text after the cursor that goes on with the line or the block (SHW-7), in the code editor. Monaco draws it, takes it with Tab as one step of Undo, takes
 * a word with Ctrl+Right and drops it with Escape; this says when the host is asked, and with what.
 *
 * Quiet: a pause before asking, and nothing is asked while an input method composes, with several cursors, or in a comment where the workspace does not want
 * it. An answer is kept for its place and for whoever types along it, so that the same is not asked twice.
 */
import { IContextKeyService, type ContextKeys } from 'monaco-editor/esm/vs/platform/contextkey/common/contextkey.js'
import { CODE_COMPLETION_LIMITS as LIMITS, type CodeCompletionAnswer } from '@nexgile/shared/protocol'
import { answered, isAsking, isSuggestedIn, suggestions } from '@/code-completion/store'
import { gotNoAnswer } from '@/lib/kept-read'
import { KeptAnswers } from './kept-answers'
import { fileModels } from './file-models'
import { languageDocumentOf } from './language-client'
import { monaco } from './monaco'

/** Before the model is asked, and Monaco waits 50 ms itself: short where a person stops to think, longer within a word, which most often goes on. */
const pauseAfter = (before: string) => (/[\p{L}\p{N}_]$/u.test(before) ? 150 : 75)
/** `StandardTokenType.Comment` of Monaco. */
const COMMENT = 1

const kept = new KeptAnswers()
const NONE: monaco.languages.InlineCompletions = { items: [] }
/** Editors in which an input method composes now, and those where it has just ended. */
const composing = new WeakSet<monaco.editor.ICodeEditor>()
const composed = new WeakSet<monaco.editor.ICodeEditor>()

const pause = (ms: number, token: monaco.CancellationToken) => new Promise<void>((done) => {
  const timer = setTimeout(end, ms)
  const sub = token.onCancellationRequested(end)
  function end() {
    clearTimeout(timer)
    sub.dispose()
    done()
  }
})

interface WithServices {
  invokeWithinContext<T>(run: (services: { get(id: typeof IContextKeyService): ContextKeys }) => T): T
}
interface WithTokens {
  tokenization?: { tokenizeIfCheap(line: number): void; getLineTokens(line: number): { getCount(): number; findTokenIndexAtOffset(offset: number): number; getStandardTokenType(index: number): number } }
}
function isInComment(model: monaco.editor.ITextModel, { lineNumber, column }: monaco.IPosition): boolean {
  const { tokenization } = model as unknown as WithTokens
  tokenization?.tokenizeIfCheap(lineNumber)
  const tokens = tokenization?.getLineTokens(lineNumber)
  return !!tokens && tokens.getCount() > 0 && tokens.getStandardTokenType(tokens.findTokenIndexAtOffset(Math.max(0, column - 2))) === COMMENT
}

/** The other files that are open, the newest first. */
const othersOpen = (path: string) => fileModels.readyPaths().filter(one => one !== path).reverse().slice(0, LIMITS.openFiles * 3)

const provider: monaco.languages.InlineCompletionsProvider = {
  async provideInlineCompletions(model, position, context, token) {
    const path = fileModels.pathForUri(model.uri.toString())
    const entry = path === undefined ? undefined : fileModels.get(path)
    if (!path || !entry || entry.readOnly || !isSuggestedIn(model.getLanguageId())) return NONE
    const editor = monaco.editor.getEditors().find(one => one.getModel() === model && one.hasTextFocus())
    if (!editor || composing.has(editor) || (editor.getSelections()?.length ?? 1) > 1) return NONE
    if (suggestions().state?.inComments === false && isInComment(model, position)) return NONE

    // With the list of names open, what goes on after the chosen name
    const chosen = context.selectedSuggestionInfo
    const from = chosen ? { lineNumber: chosen.range.startLineNumber, column: chosen.range.startColumn } : position
    const offset = model.getOffsetAt(from)
    const start = model.getPositionAt(Math.max(0, offset - LIMITS.before))
    const before = model.getValueInRange(monaco.Range.fromPositions(start, from), monaco.editor.EndOfLinePreference.LF) + (chosen?.text ?? '')
    const after = model.getValueInRange(monaco.Range.fromPositions(position, model.getPositionAt(model.getOffsetAt(position) + LIMITS.after)), monaco.editor.EndOfLinePreference.LF)
    const place = { path, offset: offset + (chosen?.text.length ?? 0), before, after }
    const show = (text: string): monaco.languages.InlineCompletions => ({
      items: text ? [{ insertText: (chosen?.text ?? '') + text, range: chosen ? chosen.range : monaco.Range.fromPositions(position, position) }] : [],
      enableForwardStability: true,
    })
    const known = kept.find(place)
    if (known !== null) return show(known)

    // Somebody who asks by the key of the editor waits for nothing; the end of a composition is typing like any other
    if (context.triggerKind === monaco.languages.InlineCompletionTriggerKind.Automatic || composed.delete(editor)) await pause(pauseAfter(before), token)
    if (token.isCancellationRequested) return NONE
    isAsking(true)
    const mine = ++newest
    let answer: CodeCompletionAnswer
    try {
      const root = languageDocumentOf(model)?.root
      answer = await window.electronAPI.workbenchCompleteCode({ path, ...(root ? { root } : {}), languageId: model.getLanguageId(), before, after, line: position.lineNumber, column: position.column, open: othersOpen(path) })
    } catch (error) {
      answer = { text: '', trouble: gotNoAnswer(error) ? 'slow' : 'failed' }
    } finally {
      if (mine === newest) isAsking(false)
    }
    if (mine === newest) answered(path, answer)
    if (!answer.isDropped && !answer.trouble) kept.add(place, answer.text)
    return token.isCancellationRequested ? NONE : show(answer.text)
  },
  freeInlineCompletions() {},
}
let newest = 0

/** Asks for one editor while it is shown; the provider is there as long as one of them is. */
let users = 0
let registered: monaco.IDisposable | null = null
export function suggestIn(editor: monaco.editor.IStandaloneCodeEditor, onVisible: (isVisible: boolean) => void): () => void {
  users++
  registered ??= monaco.languages.registerInlineCompletionsProvider({ pattern: '**' }, provider)
  const keys = (editor as unknown as WithServices).invokeWithinContext(services => services.get(IContextKeyService))
  let isVisible = false
  const look = () => {
    const now = keys.getContextKeyValue<boolean>('inlineSuggestionVisible') === true
    if (now !== isVisible) onVisible((isVisible = now))
  }
  const subs = [
    keys.onDidChangeContext(look),
    editor.onDidCompositionStart(() => { composing.add(editor) }),
    editor.onDidCompositionEnd(() => {
      composing.delete(editor)
      composed.add(editor)
      setTimeout(() => editor.trigger('suggestions', 'editor.action.inlineSuggest.trigger', {}))
    }),
    // What somebody dropped does not come back with the next letter
    editor.onKeyDown((event) => {
      const path = editor.getModel() && fileModels.pathForUri(editor.getModel()!.uri.toString())
      if (event.keyCode === monaco.KeyCode.Escape && isVisible && path) kept.forget(path)
    }),
  ]
  return () => {
    for (const sub of subs) sub.dispose()
    if (isVisible) onVisible(false)
    if (--users > 0) return
    registered?.dispose()
    registered = null
    kept.clear()
  }
}

export const SUGGESTION_KEYS = {
  take: 'editor.action.inlineSuggest.commit',
  word: 'editor.action.inlineSuggest.acceptNextWord',
  drop: 'editor.action.inlineSuggest.hide',
} as const
