/**
 * Which files of the repository the programs of the made-up company load that they would not find where they run. They run with the image of the
 * Runtime, which has the sources of the Runtime alone: everything else has to be given to them. For the tests of ../compose.yaml and ../kind.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { ROOT } from '../../image-rules.ts'

/** `programs` and `given` are paths from the root of the repository; `given` names files and folders. */
export function missingFor(programs: readonly string[], given: readonly string[]): string[] {
  const lastStage = readFileSync(join(ROOT, 'infra/Dockerfile.agent-runtime'), 'utf8').split(/^FROM /m).at(-1)!
  const inImage = [...lastStage.matchAll(/^COPY (?!--from)(.+) \/app\/\S+$/gm)].flatMap(([, from]) => from!.split(' '))
  const loaded = new Set<string>()
  const load = (file: string): void => {
    if (loaded.has(file)) return
    loaded.add(file)
    if (!/\.tsx?$/.test(file)) return
    const code = readFileSync(join(ROOT, file), 'utf8').replace(/^#!.*/, '')
    for (const { path } of new Bun.Transpiler({ loader: file.endsWith('x') ? 'tsx' : 'ts' }).scanImports(code)) if (path.startsWith('.')) load(normalize(join(dirname(file), path)))
  }
  for (const program of programs) load(program)
  return [...loaded].filter((file) => ![...inImage, ...given].some((one) => file === one || file.startsWith(`${one}/`)))
}
