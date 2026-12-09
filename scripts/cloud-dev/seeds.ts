/**
 * Runs the seeds of infra/dev/seed (OPS-01 step 8): in dependency order, each once per data folder
 * and version (marker infra/.data/seeded.json), skipped with a reason while it is not ready. A seed
 * with a `present` check runs again when the marker says it ran but its data is gone.
 * `cloud:dev` runs them in two phases: the `backing` seeds before the host services start (data a
 * service needs at startup, such as PLT-17's buckets), then the others once the services are healthy.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { DevSeed, SeedContext, SeedPhase } from '../../infra/dev/seed/index.ts'
import type { DevServiceId } from './services.ts'

export interface SeedMarker { [name: string]: { version: number; at: string } }

export interface SeedResult {
  name: string
  status: 'ran' | 'done' | 'skipped' | 'failed'
  detail?: string
}

export function readMarker(file: string): SeedMarker {
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as SeedMarker
  } catch {
    return {}
  }
}

/** Seeds in dependency order (stable: registry order among equals). Throws on an unknown dependency or a cycle. */
export function seedOrder(seeds: DevSeed[]): DevSeed[] {
  const byName = new Map(seeds.map(s => [s.name, s]))
  if (byName.size !== seeds.length) throw new Error('two seeds have the same name')
  const ordered: DevSeed[] = []
  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (seed: DevSeed, path: string[]) => {
    if (state.get(seed.name) === 'done') return
    if (state.get(seed.name) === 'visiting') throw new Error(`seed dependency cycle: ${[...path, seed.name].join(' -> ')}`)
    state.set(seed.name, 'visiting')
    for (const dep of seed.dependsOn ?? []) {
      const target = byName.get(dep)
      if (!target) throw new Error(`seed ${seed.name} depends on unknown seed ${dep}`)
      visit(target, [...path, seed.name])
    }
    state.set(seed.name, 'done')
    ordered.push(seed)
  }
  for (const seed of seeds) visit(seed, [])
  return ordered
}

export const seedPhase = (seed: DevSeed): SeedPhase => seed.phase ?? 'services'

/**
 * Throws when a `backing` seed could not run before the host services: it names a host service, or
 * depends on a seed that runs after them.
 */
export function checkSeedPhases(seeds: DevSeed[]): void {
  const byName = new Map(seeds.map(s => [s.name, s]))
  for (const seed of seeds) {
    if (seedPhase(seed) !== 'backing') continue
    if (seed.services?.length) throw new Error(`seed ${seed.name} runs before the host services, so it cannot need ${seed.services.join(', ')}`)
    const later = (seed.dependsOn ?? []).find(dep => byName.get(dep) && seedPhase(byName.get(dep)!) !== 'backing')
    if (later) throw new Error(`seed ${seed.name} runs before the host services, so it cannot depend on seed ${later}, which runs after them`)
  }
}

export interface RunSeedsOptions {
  markerFile: string
  /** Whether a host service is running and healthy (waits up to its own timeout). */
  serviceReady(id: DevServiceId): Promise<boolean>
  /**
   * Run only the seeds of this phase (all seeds when left out). A seed of the `backing` phase that
   * has run on this data folder still counts as done for the `services` seeds that depend on it.
   */
  phase?: SeedPhase
  now?: () => Date
}

export async function runSeeds(seeds: DevSeed[], ctx: SeedContext, opts: RunSeedsOptions): Promise<SeedResult[]> {
  checkSeedPhases(seeds)
  const marker = readMarker(opts.markerFile)
  const results: SeedResult[] = []
  const completed = new Set<string>()
  for (const seed of seedOrder(seeds)) {
    if (opts.phase && seedPhase(seed) !== opts.phase) {
      // A backing seed ran (or not) before this phase: its marker says whether it is done.
      if (marker[seed.name]?.version === seed.version) completed.add(seed.name)
      continue
    }
    const blocked = (seed.dependsOn ?? []).find(dep => !completed.has(dep))
    if (blocked) { results.push({ name: seed.name, status: 'skipped', detail: `waits for seed ${blocked}` }); continue }
    let gone = false
    if (marker[seed.name]?.version === seed.version) {
      gone = seed.present ? !(await seed.present(ctx).catch(() => false)) : false
      if (!gone) { completed.add(seed.name); results.push({ name: seed.name, status: 'done', detail: `v${seed.version}` }); continue }
      ctx.log(`[seed ${seed.name}] the data it made is gone (removed outside cloud:reset): running it again`)
    }
    let missing: DevServiceId | undefined
    for (const id of seed.services ?? []) if (!(await opts.serviceReady(id))) { missing = id; break }
    if (missing) { results.push({ name: seed.name, status: 'skipped', detail: `needs ${missing}, which is not running` }); continue }
    const ready = await seed.ready(ctx)
    if (ready !== true) { results.push({ name: seed.name, status: 'skipped', detail: ready.skip }); continue }
    try {
      await seed.run({ ...ctx, log: (msg: string) => ctx.log(`[seed ${seed.name}] ${msg}`) })
    } catch (error) {
      results.push({ name: seed.name, status: 'failed', detail: error instanceof Error ? error.message : String(error) })
      continue
    }
    marker[seed.name] = { version: seed.version, at: (opts.now?.() ?? new Date()).toISOString() }
    writeFileSync(opts.markerFile, JSON.stringify(marker, null, 2))
    completed.add(seed.name)
    results.push({ name: seed.name, status: 'ran', detail: gone ? `v${seed.version}, its data was gone` : `v${seed.version}` })
  }
  return results
}
