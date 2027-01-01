/**
 * `boxes template` makes the template of the sealed box in an account at E2B (APP-4, #2149), so that an area can use that account for code. The key stands in the
 * environment: whoever lists the programs of a machine sees what is behind a command.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { networkSettings } from '@nexgile/agent-runtime/http'
import { BOX_FILES, type BoxFiles, E2bApi, OUTSIDE_PLACES, PlaceProblem, TEMPLATE_BASE, templateDockerfile, templateSteps } from '@nexgile/agent-runtime/outside-places'
import type { Output } from './main.ts'
import { openOutside } from './models-part.ts'
import { readSettings, SettingsError } from './settings.ts'

export const TEMPLATE_KEY = 'E2B_API_KEY'
export const USUAL_TEMPLATE = 'nexgile-agent-box'
/** Enough for a program with the usual limits, its folder, the walls, and the system of the machine. */
const USUAL_MEMORY = 1_152

export const TEMPLATE_USAGE = `boxes template [--name <name>] [--memory <MB>] [--processors <number>] [--address <https://…>] [--settings <runtime.yaml>]
                makes a template with the sealed box in your account at E2B, for code of an area there. The key stands in ${TEMPLATE_KEY}.
                --memory is that of a machine: ${USUAL_MEMORY} is enough for programs with 512 MB
       boxes template --dockerfile
                asks nobody, and writes what would be in it`

export type TemplateCommand = { what: 'template'; isShown: boolean; name: string; memoryMb: number; processors: number; address: string; settings?: string }

const text = { type: 'string' } as const
const whole = (written: string | undefined, usual: number, least: number, most: number): number | null => {
  const number = written === undefined ? usual : /^\d{1,6}$/.test(written) ? Number(written) : NaN
  return number >= least && number <= most ? number : null
}

/** Null: this is no such command. */
export function readTemplateCommand(args: string[]): TemplateCommand | null {
  const { name = USUAL_TEMPLATE, memory, processors, address = OUTSIDE_PLACES.e2b.address, settings, dockerfile: isShown = false } = parseArgs({
    args, options: { name: text, memory: text, processors: text, address: text, settings: text, dockerfile: { type: 'boolean' } }, allowPositionals: false,
  }).values
  const [memoryMb, count] = [whole(memory, USUAL_MEMORY, 512, 65_536), whole(processors, 1, 1, 64)]
  const isAddress = URL.canParse(address) && /^https?:$/.test(new URL(address).protocol)
  if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(name) || memoryMb === null || count === null || !isAddress || settings === '') return null
  return { what: 'template', isShown, name, memoryMb, processors: count, address: address.replace(/\/+$/, ''), ...(settings !== undefined && { settings }) }
}

/** Beside this program, in the repository and in the image of the Runtime. */
const FOLDER = join(import.meta.dir, '../../../infra/agent-runtime/box')
export const boxFiles = (folder = FOLDER): BoxFiles => Object.fromEntries(BOX_FILES.map((name) => [name, readFileSync(join(folder, name), 'utf8')])) as BoxFiles

/** E2B says itself how a build is, so it is asked again and again. One answer that is lost is no end. */
const EVERY_MS = 2_000
const LONGEST_MS = 30 * 60_000
const MOST_LOST = 10
export interface TemplateTimes {
  everyMs: number
  longestMs: number
}

/** Runs the command; the answer is the exit code. */
export async function templateCommand(command: TemplateCommand, output: Output, env: Record<string, string | undefined>, stopped: AbortSignal, { everyMs, longestMs }: TemplateTimes = { everyMs: EVERY_MS, longestMs: LONGEST_MS }): Promise<number> {
  const files = boxFiles()
  if (command.isShown) {
    output.out(templateDockerfile(files).trimEnd())
    return 0
  }
  const key = env[TEMPLATE_KEY]?.trim()
  if (!key) {
    output.err(`${TEMPLATE_KEY} is empty. Write a key of your account at E2B into it: ${OUTSIDE_PLACES.e2b.keyAt}`)
    return 2
  }
  try {
    const { fetch } = await openOutside(command.settings === undefined ? { network: networkSettings.parse({}), folder: process.cwd() } : readSettings(command.settings, env), env)
    const api = new E2bApi({ fetch, address: command.address, key: async () => key })
    const { name, memoryMb, processors } = command
    const made = await api.nameTemplate({ name, memoryMb, processors })
    await api.buildTemplate(made, { base: TEMPLATE_BASE, steps: templateSteps(files) })
    output.err(`E2B makes the template "${name}". That takes a few minutes, and goes on there if you stop this command.`)
    let [seen, lost] = [0, 0]
    for (const began = Date.now(); Date.now() - began < longestMs; await Bun.sleep(everyMs)) {
      if (stopped.aborted) return 1
      const now = await api.templateState(made, seen).catch((error: unknown) => {
        if (!(error instanceof PlaceProblem) || ++lost > MOST_LOST) throw error
        return null
      })
      if (now === null) continue
      lost = 0
      seen += now.lines.length
      for (const line of now.lines) output.err(line)
      if (now.state === 'ready') {
        output.out(`The template "${name}" is ready, with ${memoryMb} MB and ${processors === 1 ? 'one processor' : `${processors} processors`} for each machine. An administrator writes its name on the page "Sealed box" of an area.`)
        return 0
      }
      if (now.state === 'error') {
        output.err(`E2B could not make the template "${name}": ${now.why ?? 'it does not say why'}`)
        return 1
      }
    }
    output.err(`The template "${name}" is not ready after ${Math.round(longestMs / 60_000)} minutes. Look at it in your account at E2B.`)
    return 1
  } catch (error) {
    if (error instanceof PlaceProblem) output.err(error.message)
    else if (error instanceof SettingsError) output.err(`${command.settings}: ${error.message}`)
    else throw error
    return error instanceof SettingsError ? 2 : 1
  }
}
