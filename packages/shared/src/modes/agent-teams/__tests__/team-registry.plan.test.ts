import { afterEach, beforeEach, describe, expect, it, test, vi as bunVi, setSystemTime } from "bun:test"

// The Coding Agent's vitest helpers this spec uses, on bun:test
const vi = {
	...bunVi,
	setSystemTime: (time: number | Date) => setSystemTime(time instanceof Date ? time : new Date(time)),
	advanceTimersByTimeAsync: async (ms: number) => {
		bunVi.advanceTimersByTime(ms)
		for (let i = 0; i < 10; i++) await Promise.resolve()
	},
	waitFor: async (fn: () => unknown, options: { timeout?: number } = {}) => {
		const end = Date.now() + (options.timeout ?? 1000)
		for (;;) {
			try {
				return await fn()
			} catch (error) {
				if (Date.now() > end) throw error
				await new Promise((resolve) => setTimeout(resolve, 5))
			}
		}
	},
} as typeof bunVi & Record<string, any>

// Not ported, so their tests are left out: the team's saved state (#124), auto mode's review of
// team messages (G-38), a member's ask brought to the lead's chat (G-42) and members in their own
// git worktrees (#363).
// Ported from the Coding Agent (src/core/agent-teams/__tests__/TeamRegistry.plan.spec.ts)


import { TeamRegistry, TEAM_LEAD_NAME, MAX_TEAM_TASKS, MAX_TEAM_TASK_BLOCKERS } from "../team-registry.ts"
import { formatTeamEnvironmentSection } from "../format-team.ts"

/**
 * Agent Teams (G9): the orchestrator plans the list a team starts with. The
 * items get T1, T2… in order, start pending and unclaimed, are added by the
 * orchestrator, and may wait for each other under the rules team_tasks keeps.
 */

let registry: TeamRegistry

beforeEach(() => {
	registry = new TeamRegistry()
})

const id = (name: string) => `${name}-id`

const members = (names: string[] = ["backend", "frontend"]) =>
	names.map((name) => ({ taskId: id(name), name, mode: "code", message: `Build the ${name}.` }))

describe("planTasks", () => {
	it("numbers the items in order, pending and unclaimed, added by the orchestrator", () => {
		const plan = registry.planTasks([
			{ title: "  Define   the API ", note: " GET /items " },
			{ title: "Write the client", blockedBy: ["T1"] },
		])

		expect(plan.ok).toBe(true)
		if (!plan.ok) return
		expect(plan.tasks.map(({ createdAt, updatedAt, ...rest }) => rest)).toEqual([
			{ id: "T1", title: "Define the API", status: "pending", createdBy: TEAM_LEAD_NAME, note: "GET /items" },
			{ id: "T2", title: "Write the client", status: "pending", createdBy: TEAM_LEAD_NAME, blockedBy: ["T1"] },
		])
		expect(TEAM_LEAD_NAME).toBe("orchestrator")
	})

	it("lets an item wait for a later one, normalising ids, each once", () => {
		const plan = registry.planTasks([
			{ title: "Ship", blockedBy: ["t3", "#2", "T3", " 2 "] },
			{ title: "Build" },
			{ title: "Test", blockedBy: ["T2"] },
		])

		expect(plan.ok && plan.tasks.map((t) => t.blockedBy)).toEqual([["T3", "T2"], undefined, ["T2"]])
	})

	it("leaves out a blank note and an empty wait list", () => {
		const plan = registry.planTasks([{ title: "One", note: "   ", blockedBy: [] }])

		expect(plan.ok && plan.tasks[0]).not.toHaveProperty("note")
		expect(plan.ok && plan.tasks[0]).not.toHaveProperty("blockedBy")
	})

	it.each([
		[[{ title: "  " }], "Planned item T1 needs a title."],
		[[{ title: "x".repeat(201) }], "Planned item T1: titles are limited to 200 characters."],
		[
			[{ title: "One" }, { title: "Two", note: "n".repeat(1001) }],
			"Planned item T2: Notes are limited to 1000 characters.",
		],
		[[{ title: "One", blockedBy: ["T1"] }], "Planned item T1: T1 cannot wait for itself."],
		[
			[{ title: "One" }, { title: "Two", blockedBy: ["T9"] }],
			'Planned item T2: blocked_by names "T9", which is not a team task. Existing ids: T1, T2.',
		],
		[
			[
				{ title: "One", blockedBy: ["T3"] },
				{ title: "Two", blockedBy: ["T1"] },
				{ title: "Three", blockedBy: ["T2"] },
			],
			"Planned item T3: T3 cannot wait for T2: T2 waits for T1 waits for T3, so none of them could ever start.",
		],
	])("refuses %j", (items, error) => {
		expect(registry.planTasks(items)).toEqual({ ok: false, error })
	})

	it("refuses more blockers than an item may have, and a list longer than the team's", () => {
		const many = Array.from({ length: MAX_TEAM_TASK_BLOCKERS + 2 }, (_, i) => ({ title: `Item ${i + 1}` }))
		many[0] = { title: "Waits", blockedBy: many.slice(1).map((_, i) => `T${i + 2}`) } as never
		expect(registry.planTasks(many)).toEqual({
			ok: false,
			error: `Planned item T1: An item can wait for at most ${MAX_TEAM_TASK_BLOCKERS} others.`,
		})

		const tooLong = Array.from({ length: MAX_TEAM_TASKS + 1 }, (_, i) => ({ title: `Item ${i + 1}` }))
		expect(registry.planTasks(tooLong)).toEqual({
			ok: false,
			error: `A team task list holds at most ${MAX_TEAM_TASKS} items (got ${MAX_TEAM_TASKS + 1}).`,
		})
		expect(registry.planTasks(tooLong.slice(0, MAX_TEAM_TASKS)).ok).toBe(true)
	})
})

describe("a team that starts with a plan", () => {
	it("holds the planned items, and the next item a member adds follows them", () => {
		registry.createTeam({
			parentTaskId: "parent",
			members: members(),
			tasks: [{ title: "Define the API" }, { title: "Write the client", blockedBy: ["T1"] }],
		})

		const listed = registry.listTasks(id("backend"))
		expect(listed.ok && listed.tasks.map((t) => [t.id, t.createdBy, t.status, t.owner])).toEqual([
			["T1", "orchestrator", "pending", undefined],
			["T2", "orchestrator", "pending", undefined],
		])
		expect(registry.addTask(id("frontend"), "Write docs")).toMatchObject({ ok: true, task: { id: "T3" } })
	})

	it("keeps the waits: a member claims what waits for nothing, and is told when the rest is free", () => {
		registry.createTeam({
			parentTaskId: "parent",
			members: members(),
			tasks: [{ title: "Define the API" }, { title: "Write the client", blockedBy: ["T1"] }],
		})

		expect(registry.claimTask(id("frontend"), "T2")).toMatchObject({ ok: false })
		expect(registry.claimTask(id("backend"), "T1")).toMatchObject({ ok: true })
		expect(registry.updateTask(id("backend"), "T1", { status: "completed" })).toMatchObject({ ok: true })
		expect(registry.takeUnread(id("frontend")).map((m) => m.text)).toEqual([
			'T1 is completed, so this item no longer waits for anything: T2 "Write the client" (unclaimed).',
		])
		expect(registry.claimTask(id("frontend"), "T2")).toMatchObject({ ok: true })
	})

	it("is shown to every member from its first turn", () => {
		const snapshot = registry.createTeam({
			parentTaskId: "parent",
			members: members(),
			tasks: [{ title: "Define the API" }, { title: "Write the client", blockedBy: ["T1"] }],
		})

		expect(snapshot.tasks.map((t) => t.id)).toEqual(["T1", "T2"])
		const section = formatTeamEnvironmentSection(registry.getTeam(snapshot.teamId)!, id("frontend"))
		expect(section).toContain("| T1 | Define the API | - | Pending |")
		expect(section).toContain("| T2 | Write the client | - | Pending, blocked by T1 |")
	})

	it("is not formed on a plan the registry refuses", () => {
		expect(() =>
			registry.createTeam({
				parentTaskId: "parent",
				members: members(),
				tasks: [{ title: "One", blockedBy: ["T1"] }],
			}),
		).toThrow("[TeamRegistry] Planned item T1: T1 cannot wait for itself.")
		expect(registry.membershipOf(id("backend"))).toBeUndefined()
	})

})
