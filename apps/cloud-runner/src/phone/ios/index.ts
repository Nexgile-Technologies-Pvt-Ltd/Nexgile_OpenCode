/** MCH-11: the phones of a workspace on a Mac of the organisation: `../phones.ts` with Xcode's simulator, and without everything that only Android needs. */
import { join } from 'node:path'
import { startHands } from '../../screen/own/hands.ts'
import { phoneFiles } from '../folder.ts'
import { WorkspacePhones, type PhonesOptions } from '../phones.ts'
import { Simulators, type SimulatorsOptions } from './simulators.ts'

export type MacPhonesOptions = Pick<PhonesOptions, 'homeDir' | 'timeScale' | 'film' | 'log' | 'now'> & {
  /** Where the phones lie on the volume (`phonesDataFolder`). */
  folder: string
  /** For the tests: a made-up Xcode and a made-up screen. */
  made?: Partial<Omit<SimulatorsOptions, 'folder' | 'onEnded' | 'onReason'>>
}

const WAITS_MS = 3_000

const nobody = (): never => { throw new Error('There is no Android on a Mac.') }

export async function macPhones({ folder, made, ...options }: MacPhonesOptions): Promise<WorkspacePhones> {
  let simulators: Simulators | undefined
  const phones = new WorkspacePhones({
    ...options, dataFolder: folder, layersFolder: join(folder, 'layers'), files: phoneFiles(folder),
    launch: nobody, layers: { placeOf: () => null, get: nobody, tidy: () => undefined, bytesOf: () => null },
    place: { reason: null, devices: [], isSlow: false }, memoryMb: null, freeMemoryMb: () => Infinity, cores: 1, runtime: process.execPath,
    toWorkspace: () => Promise.resolve(null), workspacePorts: () => Promise.resolve([]),
    simulator: ({ onEnded, onReason }) => (simulators = new Simulators({
      folder, onEnded, onReason, startHands: () => startHands('macos', folder), ...(options.timeScale !== undefined ? { timeScale: options.timeScale } : {}), ...made,
    })),
  })
  // usually it knows at once; the workspace does not wait for a Mac that was just started, whose Xcode needs minutes for its first answer
  const soon = Promise.withResolvers<void>()
  const timer = setTimeout(soon.resolve, WAITS_MS)
  await Promise.race([simulators!.look(), soon.promise])
  clearTimeout(timer)
  return phones
}
