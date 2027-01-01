/** Which program wrote these files. A name tells little, `model.yaml` can be any of four, so the first lines of what is in them count. */
import type { ModelFile, ModelFormat } from './model.ts'

/** The files of a folder that can hold a part of a model. Everything else of a repository is not read. */
export const isModelFile = (path: string): boolean => /\.(?:ya?ml|json|tmdl|bim)$/i.test(path) && !/(?:^|\/)(?:node_modules|dbt_packages|dbt_modules|\.git|\.github|\.venv|venv|logs|__MACOSX)\//.test(path)

/** The fields that stand at the beginning of the lines of a YAML file, or on the outside of a JSON file. */
function outside(text: string): ReadonlySet<string> {
  const start = text.slice(0, 2_000_000)
  const isJson = /^\s*\{/.test(start)
  if (!isJson) return new Set([...start.matchAll(/^(?:- )?["']?([A-Za-z_][\w-]*)["']?\s*:/gm)].map(([, name]) => name!))
  const names = new Set<string>()
  let depth = 0
  for (const [found, name] of start.matchAll(/"((?:[^"\\]|\\.)*)"(?=\s*:)|"(?:[^"\\]|\\.)*"|[{}[\]]/g)) {
    if (found === '{' || found === '[') depth++
    else if (found === '}' || found === ']') depth--
    else if (depth === 1 && name !== undefined) names.add(name)
  }
  return names
}

function formatOfOne({ path, text }: ModelFile): ModelFormat | null {
  if (/\.(?:tmdl|bim)$/i.test(path)) return 'power_bi'
  const names = outside(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  const has = (...wanted: string[]) => wanted.every((name) => names.has(name))
  if (has('compatibilityLevel') || (has('model') && /"model"\s*:\s*\{/.test(text) && /"tables"\s*:\s*\[/.test(text))) return 'power_bi'
  if (has('semantic_model') && /\bdatasets\b/.test(text)) return 'ossie'
  if (has('semantic_models')) return 'dbt'
  if (has('source') && (has('measures') || has('dimensions') || has('fields'))) return 'databricks'
  if (has('tables') && /\bbase_table\b/.test(text)) return 'snowflake'
  if (has('models') || has('metrics') || has('saved_queries')) return 'dbt'
  return null
}

/** The format of most files. A folder of dbt also holds files that say nothing. */
export function formatOf(files: readonly ModelFile[]): ModelFormat | null {
  const count = new Map<ModelFormat, number>()
  for (const file of files) { const format = formatOfOne(file); if (format) count.set(format, (count.get(format) ?? 0) + 1) }
  return [...count].sort(([, left], [, right]) => right - left)[0]?.[0] ?? null
}
