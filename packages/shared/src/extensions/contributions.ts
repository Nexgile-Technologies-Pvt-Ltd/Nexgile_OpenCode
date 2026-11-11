/**
 * Contributions of installed extensions (#67), read from their folders for the code editor:
 * languages (with language-configuration.json), grammars, themes, snippets, commands, keybindings
 * and configuration defaults. Only enabled extensions without problems contribute.
 */

import { existsSync, readFileSync, realpathSync } from 'fs'
import { dirname, join, resolve, sep } from 'path'
import { keybindingKeyFor, safeRelativePath, type ExtensionManifest } from './manifest.ts'
import { parseSnippetFile } from './snippets.ts'
import { mergeThemeData, readThemeData, toMonacoTheme, type MonacoThemeData, type VsCodeThemeData } from './theme.ts'
import { readJsonc, type InstalledExtension } from './storage.ts'
import type { ExtensionContributions } from './types.ts'

export type ActiveExtension = InstalledExtension & { manifest: ExtensionManifest }

/** Enabled extensions that can run. */
export function activeExtensions(installed: InstalledExtension[]): ActiveExtension[] {
  return installed.filter((item): item is ActiveExtension => item.enabled && !item.problem && !!item.manifest)
}

/** An extension-relative path as an absolute path inside the extension folder, or null. */
export function resolveInExtension(extensionPath: string, relativePath: string): string | null {
  const safe = safeRelativePath(relativePath)
  if (!safe) return null
  const root = resolve(extensionPath)
  const target = resolve(root, safe)
  if (!target.startsWith(root + sep)) return null
  // Symlinks must not lead out of the folder either
  try {
    const real = realpathSync(target)
    const realRoot = realpathSync(root)
    if (real !== realRoot && !real.startsWith(realRoot + sep)) return null
  } catch {
    return null
  }
  return target
}

function readJsoncSafe(path: string | null): unknown {
  if (!path || !existsSync(path)) return undefined
  try {
    return readJsonc(path)
  } catch {
    return undefined
  }
}

export function collectContributions(installed: InstalledExtension[], platform: NodeJS.Platform = process.platform): Omit<ExtensionContributions, 'revision' | 'providers' | 'colorTheme'> {
  const out: Omit<ExtensionContributions, 'revision' | 'providers' | 'colorTheme'> = {
    languages: [], grammars: [], themes: [], snippets: [], commands: [], keybindings: [],
  }
  for (const extension of activeExtensions(installed)) {
    const { contributes } = extension.manifest
    const extensionId = extension.id
    for (const language of contributes.languages) {
      const configuration = language.configuration ? readJsoncSafe(resolveInExtension(extension.path, language.configuration)) : undefined
      out.languages.push({
        extensionId,
        id: language.id,
        extensions: language.extensions ?? [],
        filenames: language.filenames ?? [],
        aliases: language.aliases ?? [],
        mimetypes: language.mimetypes ?? [],
        ...(language.firstLine ? { firstLine: language.firstLine } : {}),
        ...(configuration && typeof configuration === 'object' ? { configuration: configuration as Record<string, unknown> } : {}),
      })
    }
    for (const grammar of contributes.grammars) out.grammars.push({ extensionId, ...grammar })
    for (const theme of contributes.themes) out.themes.push({ extensionId, label: theme.label, uiTheme: theme.uiTheme, ...(theme.id ? { id: theme.id } : {}) })
    for (const snippet of contributes.snippets) {
      const data = readJsoncSafe(resolveInExtension(extension.path, snippet.path))
      out.snippets.push(...parseSnippetFile(data, extensionId, snippet.language))
    }
    for (const command of contributes.commands) out.commands.push({ extensionId, ...command })
    for (const binding of contributes.keybindings) {
      out.keybindings.push({
        extensionId,
        command: binding.command,
        key: keybindingKeyFor(binding, platform),
        ...(binding.when ? { when: binding.when } : {}),
        ...(binding.args !== undefined ? { args: binding.args } : {}),
      })
    }
  }
  return out
}

/** Defaults of every setting the active extensions declare (contributes.configuration). */
export function configurationDefaults(installed: InstalledExtension[]): Record<string, unknown> {
  const defaults: Record<string, unknown> = {}
  for (const extension of activeExtensions(installed)) {
    for (const [key, property] of Object.entries(extension.manifest.contributes.configuration)) {
      if (property.default !== undefined) defaults[key] = property.default
    }
  }
  return defaults
}

/** A contributed grammar's file, by scope name. */
export function readGrammarFile(installed: InstalledExtension[], scopeName: string): { path: string; content: string } | null {
  for (const extension of activeExtensions(installed)) {
    const grammar = extension.manifest.contributes.grammars.find(item => item.scopeName === scopeName)
    if (!grammar) continue
    const path = resolveInExtension(extension.path, grammar.path)
    if (!path || !existsSync(path)) return null
    return { path, content: readFileSync(path, 'utf-8') }
  }
  return null
}

/** Reads a theme file and the files it `include`s (at most a few levels). */
export function loadThemeFile(path: string, extensionPath: string, depth = 0): VsCodeThemeData {
  const data = readThemeData(readJsonc(path))
  const { include, ...theme } = data
  if (!include || depth >= 5) return theme
  const includePath = resolveInExtension(extensionPath, join(dirname(path).slice(resolve(extensionPath).length + 1), include).replace(/\\/g, '/'))
  if (!includePath || !existsSync(includePath)) return theme
  return mergeThemeData(loadThemeFile(includePath, extensionPath, depth + 1), theme)
}

/** A contributed theme (by label or id) as a Monaco theme, or null when no active extension has it. */
export function loadMonacoTheme(installed: InstalledExtension[], label: string): MonacoThemeData | null {
  for (const extension of activeExtensions(installed)) {
    const theme = extension.manifest.contributes.themes.find(item => item.label === label || item.id === label)
    if (!theme) continue
    const path = resolveInExtension(extension.path, theme.path)
    if (!path || !existsSync(path)) return null
    return toMonacoTheme(loadThemeFile(path, extension.path), theme.uiTheme)
  }
  return null
}
