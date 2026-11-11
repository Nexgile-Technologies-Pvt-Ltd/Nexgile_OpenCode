/**
 * language-configuration.json (#67) as Monaco's LanguageConfiguration: comments, brackets,
 * auto-closing and surrounding pairs, word pattern, indentation rules, folding markers and
 * on-enter rules. Regular expressions are written as strings (or { pattern, flags }) in the file.
 */

export interface LanguageConfigurationOut {
  comments?: { lineComment?: string; blockComment?: [string, string] }
  brackets?: Array<[string, string]>
  autoClosingPairs?: Array<{ open: string; close: string; notIn?: string[] }>
  surroundingPairs?: Array<{ open: string; close: string }>
  wordPattern?: RegExp
  indentationRules?: { increaseIndentPattern: RegExp; decreaseIndentPattern: RegExp; indentNextLinePattern?: RegExp; unIndentedLinePattern?: RegExp }
  folding?: { offSide?: boolean; markers?: { start: RegExp; end: RegExp } }
  onEnterRules?: Array<{ beforeText: RegExp; afterText?: RegExp; previousLineText?: RegExp; action: { indentAction: number; appendText?: string; removeText?: number } }>
  autoCloseBefore?: string
}

/** VS Code's IndentAction names, as Monaco's enum values (None, Indent, IndentOutdent, Outdent). */
const INDENT_ACTIONS: Record<string, number> = { none: 0, indent: 1, indentoutdent: 2, outdent: 3 }

export function toRegExp(value: unknown): RegExp | undefined {
  try {
    if (typeof value === 'string') return new RegExp(value)
    if (value && typeof value === 'object' && typeof (value as { pattern?: unknown }).pattern === 'string') {
      const { pattern, flags } = value as { pattern: string; flags?: unknown }
      return new RegExp(pattern, typeof flags === 'string' ? flags.replace(/[^gimsuy]/g, '') : undefined)
    }
  } catch {
    // Invalid patterns are left out
  }
  return undefined
}

function pair(value: unknown): [string, string] | undefined {
  return Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'string' ? [value[0], value[1]] : undefined
}

function pairs(value: unknown): Array<{ open: string; close: string; notIn?: string[] }> {
  if (!Array.isArray(value)) return []
  const out: Array<{ open: string; close: string; notIn?: string[] }> = []
  for (const item of value) {
    const asPair = pair(item)
    if (asPair) {
      out.push({ open: asPair[0], close: asPair[1] })
    } else if (item && typeof item === 'object' && typeof item.open === 'string' && typeof item.close === 'string') {
      const notIn = Array.isArray(item.notIn) ? item.notIn.filter((n: unknown): n is string => typeof n === 'string') : typeof item.notIn === 'string' ? [item.notIn] : undefined
      out.push({ open: item.open, close: item.close, ...(notIn?.length ? { notIn } : {}) })
    }
  }
  return out
}

export function toMonacoLanguageConfiguration(raw: Record<string, unknown>): LanguageConfigurationOut {
  const out: LanguageConfigurationOut = {}
  const comments = raw.comments as Record<string, unknown> | undefined
  if (comments && typeof comments === 'object') {
    const lineComment = typeof comments.lineComment === 'string' ? comments.lineComment : undefined
    const blockComment = pair(comments.blockComment)
    if (lineComment || blockComment) out.comments = { ...(lineComment ? { lineComment } : {}), ...(blockComment ? { blockComment } : {}) }
  }
  if (Array.isArray(raw.brackets)) out.brackets = raw.brackets.map(pair).filter((p): p is [string, string] => !!p)
  const autoClosing = pairs(raw.autoClosingPairs)
  if (autoClosing.length) out.autoClosingPairs = autoClosing
  const surrounding = pairs(raw.surroundingPairs).map(({ open, close }) => ({ open, close }))
  if (surrounding.length) out.surroundingPairs = surrounding
  const wordPattern = toRegExp(raw.wordPattern)
  if (wordPattern) out.wordPattern = wordPattern
  if (typeof raw.autoCloseBefore === 'string') out.autoCloseBefore = raw.autoCloseBefore

  const indentation = raw.indentationRules as Record<string, unknown> | undefined
  if (indentation && typeof indentation === 'object') {
    const increaseIndentPattern = toRegExp(indentation.increaseIndentPattern)
    const decreaseIndentPattern = toRegExp(indentation.decreaseIndentPattern)
    if (increaseIndentPattern && decreaseIndentPattern) {
      const indentNextLinePattern = toRegExp(indentation.indentNextLinePattern)
      const unIndentedLinePattern = toRegExp(indentation.unIndentedLinePattern)
      out.indentationRules = {
        increaseIndentPattern, decreaseIndentPattern,
        ...(indentNextLinePattern ? { indentNextLinePattern } : {}),
        ...(unIndentedLinePattern ? { unIndentedLinePattern } : {}),
      }
    }
  }

  const folding = raw.folding as Record<string, unknown> | undefined
  if (folding && typeof folding === 'object') {
    const markers = folding.markers as Record<string, unknown> | undefined
    const start = toRegExp(markers?.start)
    const end = toRegExp(markers?.end)
    out.folding = {
      ...(typeof folding.offSide === 'boolean' ? { offSide: folding.offSide } : {}),
      ...(start && end ? { markers: { start, end } } : {}),
    }
  }

  if (Array.isArray(raw.onEnterRules)) {
    const rules: NonNullable<LanguageConfigurationOut['onEnterRules']> = []
    for (const rule of raw.onEnterRules as Array<Record<string, unknown>>) {
      const beforeText = toRegExp(rule?.beforeText)
      const action = rule?.action as Record<string, unknown> | undefined
      if (!beforeText || !action) continue
      const indentAction = typeof action.indent === 'string' ? INDENT_ACTIONS[action.indent.toLowerCase()] : typeof action.indentAction === 'number' ? action.indentAction : undefined
      if (indentAction === undefined) continue
      const afterText = toRegExp(rule.afterText)
      const previousLineText = toRegExp(rule.previousLineText)
      rules.push({
        beforeText,
        ...(afterText ? { afterText } : {}),
        ...(previousLineText ? { previousLineText } : {}),
        action: {
          indentAction,
          ...(typeof action.appendText === 'string' ? { appendText: action.appendText } : {}),
          ...(typeof action.removeText === 'number' ? { removeText: action.removeText } : {}),
        },
      })
    }
    if (rules.length) out.onEnterRules = rules
  }
  return out
}

/**
 * VS Code's CompletionItemKind (the extension API's numbers) as the name of Monaco's
 * languages.CompletionItemKind member, whose numbers differ.
 */
export const COMPLETION_KIND_NAMES = [
  'Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module', 'Property',
  'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder', 'EnumMember',
  'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter', 'User', 'Issue',
] as const
