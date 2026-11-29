import type { SpecTask } from "./schema.ts"
import { specTaskLeaves } from "./tasks.ts"

/**
 * What waits for what in tasks.md. Only leaves run, so every dependency is
 * expanded to leaves: `_Depends: 2_` means every leaf of 2, and a parent's own
 * `_Depends:_` applies to each of its leaves.
 */

/** The explicit prerequisites of each leaf, as leaf IDs. Unknown IDs are dropped (SPEC103 names them). */
export function specLeafDependencies(tasks: readonly SpecTask[]): Map<string, string[]> {
	const byId = new Map(tasks.map((task) => [task.id, task]))
	const deps = new Map<string, string[]>()
	for (const task of tasks) {
		if (!task.leaf) continue
		const out = new Set<string>()
		for (
			let owner: SpecTask | undefined = task;
			owner;
			owner = owner.parentId ? byId.get(owner.parentId) : undefined
		) {
			for (const dep of owner.depends) {
				if (!byId.has(dep)) continue
				for (const leaf of specTaskLeaves(tasks, dep)) out.add(leaf.id)
			}
		}
		deps.set(task.id, [...out])
	}
	return deps
}

/**
 * Leaves in a dependency cycle (a leaf that waits for itself included), each
 * with the shortest cycle through it: `["2.1", "3.1", "2.1"]` reads "2.1 waits
 * for 3.1, which waits for 2.1".
 */
export function specDependencyCycles(deps: ReadonlyMap<string, readonly string[]>): Map<string, string[]> {
	const cycles = new Map<string, string[]>()
	for (const start of deps.keys()) {
		// Breadth-first from the leaf's prerequisites, looking for the way back to it.
		const previous = new Map<string, string>()
		const queue: string[] = []
		for (const next of deps.get(start) ?? []) {
			if (previous.has(next)) continue
			previous.set(next, start)
			queue.push(next)
		}
		let closing = previous.has(start) ? start : undefined
		for (let i = 0; i < queue.length && closing === undefined; i++) {
			const node = queue[i]!
			for (const next of deps.get(node) ?? []) {
				if (next === start) {
					closing = node
					break
				}
				if (previous.has(next)) continue
				previous.set(next, node)
				queue.push(next)
			}
		}
		if (closing === undefined) continue
		const path: string[] = []
		for (let node = closing; node !== start; node = previous.get(node)!) path.unshift(node)
		cycles.set(start, [start, ...path, start])
	}
	return cycles
}

/**
 * Waves: tasks whose prerequisites all sit in earlier waves. `ids` keeps its
 * order inside each wave; a prerequisite outside `ids` is treated as already
 * met. Tasks in a cycle are returned in `stuck`.
 */
export function specDependencyWaves(
	ids: readonly string[],
	depsOf: (id: string) => readonly string[],
): { waves: string[][]; stuck: string[] } {
	const included = new Set(ids)
	const placed = new Set<string>()
	const waves: string[][] = []
	let remaining = [...ids]
	while (remaining.length) {
		const wave = remaining.filter((id) => depsOf(id).every((dep) => !included.has(dep) || placed.has(dep)))
		if (!wave.length) break
		for (const id of wave) placed.add(id)
		waves.push(wave)
		remaining = remaining.filter((id) => !placed.has(id))
	}
	return { waves, stuck: remaining }
}
