/**
 * The Word, PowerPoint and Excel files a turn wrote (ART-44, #277), for the file cards under its
 * answer. A file asked for by name is delivered as that file, usually by a bundled tool run from
 * the shell (`xlsx-tool build out.xlsx --spec …`, `docx-tool create -o out.docx`), so the paths
 * are read from the step that wrote them:
 *
 * - a Write of an Office path;
 * - a shell command's output path (`-o` / `--output` / `--out`, or the first path after `build`,
 *   `create`, `write` or `export`);
 * - a path the step's output says it saved ("Saved to …", "Document created: …", "Wrote …").
 *
 * A file only read (`markitdown report.docx`, `xlsx-tool read data.xlsx`) is not one. Failed
 * steps are left out. Only absolute paths count: a card opens the file. Pure.
 */

export const OFFICE_FILE_PATTERN = /\.(docx|pptx|xlsx)$/i

export type OfficeFileKind = 'docx' | 'pptx' | 'xlsx'

export function officeFileKind(path: string): OfficeFileKind | null {
  const m = OFFICE_FILE_PATTERN.exec(path)
  return m ? (m[1]!.toLowerCase() as OfficeFileKind) : null
}

interface OfficeActivity {
  type?: string
  status?: string
  error?: string
  toolName?: string
  toolInput?: Record<string, unknown>
  content?: string
}

const WRITE_TOOLS = new Set(['write', 'write_file', 'create_file'])
const SHELL_TOOLS = new Set(['bash', 'shell', 'powershell', 'execute_command', 'run_command'])

const isAbsolute = (path: string) => path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')

/** Shell words, with quotes taken off (enough for the paths a tool's command names). */
function shellWords(command: string): string[] {
  const words: string[] = []
  for (const m of command.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) words.push(m[1] ?? m[2] ?? m[3] ?? '')
  return words
}

/** Office paths a shell command writes. */
function commandOutputs(command: string): string[] {
  const out: string[] = []
  const words = shellWords(command)
  words.forEach((word, i) => {
    const next = words[i + 1]
    const flag = /^(-o|--output|--out|--out-file|--outfile)$/.exec(word)
    if (flag && next && OFFICE_FILE_PATTERN.test(next)) out.push(next)
    const inline = /^(?:--output|--out)=(.+)$/.exec(word)?.[1]
    if (inline && OFFICE_FILE_PATTERN.test(inline)) out.push(inline)
    if (/^(build|create|write|export|save)$/.test(word) && next && OFFICE_FILE_PATTERN.test(next)) out.push(next)
  })
  return out
}

/** Office paths a step's output says it wrote. */
function reportedOutputs(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (!/\b(saved|created|written|wrote|exported|output)\b/i.test(line)) continue
    for (const m of line.matchAll(/(?:[A-Za-z]:[\\/]|\/|\\\\)[^\s"'`<>|]*?\.(?:docx|pptx|xlsx)\b/gi)) out.push(m[0])
  }
  return out
}

export function turnOfficeFiles(activities: readonly OfficeActivity[]): string[] {
  const files: string[] = []
  const add = (path: string) => {
    const clean = path.replace(/[),.;:]+$/, '')
    if (OFFICE_FILE_PATTERN.test(clean) && isAbsolute(clean) && !files.includes(clean)) files.push(clean)
  }
  for (const activity of activities) {
    if (activity.type !== undefined && activity.type !== 'tool') continue
    if (activity.status === 'error' || activity.error) continue
    const tool = (activity.toolName ?? '').toLowerCase()
    const input = activity.toolInput ?? {}
    if (WRITE_TOOLS.has(tool)) {
      const path = input.file_path ?? input.path
      if (typeof path === 'string') add(path)
      continue
    }
    if (SHELL_TOOLS.has(tool) && typeof input.command === 'string') {
      for (const path of commandOutputs(input.command)) add(path)
      if (typeof activity.content === 'string') for (const path of reportedOutputs(activity.content)) add(path)
    }
  }
  return files
}

/** Bytes as the card shows them: "18 KB", "2.4 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
