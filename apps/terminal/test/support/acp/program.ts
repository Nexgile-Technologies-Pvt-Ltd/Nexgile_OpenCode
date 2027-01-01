/** The strict editor and the real program, joined as an editor does it: it starts the program, and each message is a line over its pipes. */
import type { World } from '../../e2e/world'
import { MadeUpEditor, type EditorOptions } from './editor'

export interface InEditor {
  editor: MadeUpEditor
  /** What the program wrote for the log of the editor */
  log(): string
  /** The editor is closed, as by a person. */
  close(): Promise<number>
  /** The program is killed. */
  kill(): Promise<void>
  ended: Promise<number>
}

export function startEditor(world: World, options: EditorOptions = {}, { args = [], env = {}, cwd }: { args?: string[]; env?: Record<string, string>; cwd?: string } = {}): InEditor {
  const editor = new MadeUpEditor(options)
  const child = world.start(['acp', ...args], { input: 'pipe', env, ...(cwd ? { cwd } : {}) })
  const stdin = child.stdin as unknown as { write(text: string): void; flush(): void; end(): void }
  let log = ''
  void (async () => { for await (const part of child.stderr.pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) log += part })()
  void (async () => {
    let rest = ''
    for await (const part of child.stdout.pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) {
      const lines = (rest + part).split('\n')
      rest = lines.pop()!
      for (const line of lines) editor.receive(line)
    }
    // Anything else than whole lines would be a broken message for a real editor
    if (rest) editor.receive(rest)
  })()
  editor.send = (line) => { stdin.write(`${line}\n`); stdin.flush() }
  return {
    editor, log: () => log, ended: child.exited,
    close: async () => { stdin.end(); return child.exited },
    kill: async () => { child.kill('SIGKILL'); await child.exited },
  }
}
