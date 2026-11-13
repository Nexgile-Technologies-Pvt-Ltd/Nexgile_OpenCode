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
// Ported from the Coding Agent (src/core/agent-teams/__tests__/TeamRegistry.dependencies.spec.ts)


import { TeamRegistry, TEAM_SYSTEM_SENDER, MAX_TEAM_TASKS, MAX_TEAM_TASK_BLOCKERS } from "../team-registry.ts"
import {
	formatTeamAppendix,
	formatTeamEnvironmentSection,
	formatTeamTaskRow,
	openTeamTaskBlockers,
} from "../format-team.ts"

/**
 * Agent Teams (G9): an item on the shared list can wait for others. It cannot
 * be claimed, started or completed while one of them is not completed; the
 * team is told when it no longer waits; a wait can never close a loop.
 */

let registry: TeamRegistry

beforeEach(() => {
	registry = new TeamRegistry()
})

const id = (name: string) => `${name}-id`

function makeTeam(names: string[] = ["backend", "frontend", "tester"]) {
	return registry.createTeam({
		parentTaskId: "parent",
		members: names.map((name) => ({ taskId: id(name), name, mode: "code", message: `Build the ${name}.` })),
	})
}

function add(member: string, title: string, blockedBy?: string[]) {
	const added = registry.addTask(id(member), title, undefined, blockedBy)
	if (!added.ok) {
		throw new Error(added.error)
	}
	return added.task
}

/** Unread mail, without taking it. */
function mailOf(member: string) {
	return (
		registry as unknown as { teams: Map<string, { mailboxes: Map<string, { from: string; text: string }[]> }> }
	).teams
		.values()
		.next()
		.value!.mailboxes.get(id(member))!
}

describe("adding an item that waits", () => {
	it("keeps the ids it waits for, normalised, each once, in the order given", () => {
		makeTeam()
		add("backend", "Define the API")
		add("backend", "Write the schema")

		const added = registry.addTask(id("frontend"), "Write the client", undefined, ["t2", "#1", "T2", " 1 "])

		expect(added.ok && added.task.blockedBy).toEqual(["T2", "T1"])
	})

	it("leaves blockedBy off an item that waits for nothing", () => {
		makeTeam()

		expect(add("backend", "Define the API")).not.toHaveProperty("blockedBy")
		const second = registry.addTask(id("backend"), "Second", undefined, [])
		expect(second.ok && second.task).not.toHaveProperty("blockedBy")
		const listed = registry.listTasks(id("backend"))
		expect(listed.ok && listed.tasks[1]).not.toHaveProperty("blockedBy")
	})

	it("refuses an id the list does not hold, naming the ids it does", () => {
		makeTeam()
		add("backend", "Define the API")

		const refused = registry.addTask(id("frontend"), "Write the client", undefined, ["T9"])

		expect(refused).toEqual({
			ok: false,
			error: 'blocked_by names "T9", which is not a team task. Existing ids: T1.',
		})
		const listed = registry.listTasks(id("frontend"))
		expect(listed.ok && listed.tasks).toHaveLength(1)
	})

	it("refuses more than the limit", () => {
		makeTeam()
		const ids = Array.from({ length: MAX_TEAM_TASK_BLOCKERS + 1 }, (_, i) => add("backend", `Item ${i + 1}`).id)

		expect(registry.addTask(id("frontend"), "Too many", undefined, ids)).toEqual({
			ok: false,
			error: `An item can wait for at most ${MAX_TEAM_TASK_BLOCKERS} others.`,
		})
		expect(registry.addTask(id("frontend"), "Enough", undefined, ids.slice(1)).ok).toBe(true)
	})
})

describe("an item that waits cannot start", () => {
	beforeEach(() => {
		makeTeam()
		add("backend", "Define the API")
		add("backend", "Write the schema")
		add("frontend", "Write the client", ["T1", "T2"])
	})

	it("cannot be claimed, and says what it waits for with each one's status", () => {
		registry.claimTask(id("backend"), "T1")

		expect(registry.claimTask(id("frontend"), "T3")).toEqual({
			ok: false,
			error: "T3 cannot be claimed yet: it waits for T1 (in progress), T2 (pending). Work on an item that waits for nothing, or wait for a teammate to complete them: you are told when T3 no longer waits.",
		})
	})

	it("cannot be set in progress or completed through update", () => {
		expect(registry.updateTask(id("frontend"), "T3", { status: "in_progress" })).toMatchObject({
			ok: false,
			error: expect.stringContaining("T3 cannot be started yet: it waits for T1 (pending), T2 (pending)."),
		})
		expect(registry.updateTask(id("frontend"), "T3", { status: "completed" })).toMatchObject({
			ok: false,
			error: expect.stringContaining("T3 cannot be completed yet"),
		})
	})

	it("can still be renamed, noted and released", () => {
		expect(
			registry.updateTask(id("frontend"), "T3", { title: "Write the web client", note: "after the API" }).ok,
		).toBe(true)
		expect(registry.updateTask(id("frontend"), "T3", { status: "pending" }).ok).toBe(true)
	})

	it("waits only for what is not completed", () => {
		registry.claimTask(id("backend"), "T1")
		registry.updateTask(id("backend"), "T1", { status: "completed" })

		expect(registry.claimTask(id("frontend"), "T3")).toMatchObject({
			ok: false,
			error: expect.stringContaining("it waits for T2 (pending)."),
		})

		registry.claimTask(id("backend"), "T2")
		registry.updateTask(id("backend"), "T2", { status: "completed" })

		expect(registry.claimTask(id("frontend"), "T3")).toMatchObject({ ok: true, task: { status: "in_progress" } })
	})

	it("waits again when an item it waited for is reopened", () => {
		registry.updateTask(id("backend"), "T1", { status: "completed" })
		registry.updateTask(id("backend"), "T2", { status: "completed" })
		registry.claimTask(id("frontend"), "T3")
		registry.updateTask(id("backend"), "T2", { status: "pending" })

		expect(registry.updateTask(id("frontend"), "T3", { status: "completed" })).toMatchObject({
			ok: false,
			error: expect.stringContaining("it waits for T2 (pending)."),
		})
	})
})

describe("telling the team an item no longer waits", () => {
	it("tells every running teammate but the one that completed the last blocker", () => {
		makeTeam()
		add("backend", "Define the API")
		add("frontend", "Write the client", ["T1"])

		registry.updateTask(id("backend"), "T1", { status: "completed" })

		const notice = `T1 is completed, so this item no longer waits for anything: T2 "Write the client" (unclaimed).`
		expect(mailOf("frontend")).toEqual([expect.objectContaining({ from: TEAM_SYSTEM_SENDER, text: notice })])
		expect(mailOf("tester")).toEqual([expect.objectContaining({ from: TEAM_SYSTEM_SENDER, text: notice })])
		expect(mailOf("backend")).toEqual([])
	})

	it("names every item it was the last blocker of, and only those", () => {
		makeTeam()
		add("backend", "Define the API")
		add("backend", "Write the schema")
		add("frontend", "Write the client", ["T1"])
		add("tester", "Test the client", ["T1", "T2"])

		registry.updateTask(id("backend"), "T1", { status: "completed" })

		expect(mailOf("frontend").map((m) => m.text)).toEqual([
			`T1 is completed, so this item no longer waits for anything: T3 "Write the client" (unclaimed).`,
		])

		registry.updateTask(id("backend"), "T2", { status: "completed" })

		expect(mailOf("frontend").map((m) => m.text)[1]).toBe(
			`T2 is completed, so this item no longer waits for anything: T4 "Test the client" (unclaimed).`,
		)
	})

	it("says nothing when no item waited, when it was already completed, or when nobody else runs", () => {
		makeTeam(["backend", "frontend"])
		add("backend", "Define the API")
		add("frontend", "Write the client", ["T1"])
		add("backend", "Unrelated")

		registry.updateTask(id("backend"), "T3", { status: "completed" })
		expect(mailOf("frontend")).toEqual([])

		registry.updateTask(id("backend"), "T1", { status: "completed" })
		registry.updateTask(id("backend"), "T1", { note: "done", status: "completed" })
		expect(mailOf("frontend")).toHaveLength(1)

		registry.markMemberFinished(id("frontend"), "done")
		const before = mailOf("backend").length
		registry.updateTask(id("backend"), "T1", { status: "pending" })
		registry.updateTask(id("backend"), "T1", { status: "completed" })
		expect(mailOf("backend")).toHaveLength(before)
	})
})

describe("changing what an item waits for", () => {
	beforeEach(() => {
		makeTeam()
		add("backend", "One")
		add("backend", "Two", ["T1"])
		add("backend", "Three", ["T2"])
	})

	it("replaces the list, and [] clears it", () => {
		expect(registry.updateTask(id("frontend"), "T3", { blockedBy: ["T1"] })).toMatchObject({
			ok: true,
			task: { blockedBy: ["T1"] },
		})

		const cleared = registry.updateTask(id("frontend"), "T3", { blockedBy: [] })

		expect(cleared.ok && cleared.task).not.toHaveProperty("blockedBy")
		expect(registry.claimTask(id("frontend"), "T3").ok).toBe(true)
	})

	it("refuses an item waiting for itself", () => {
		expect(registry.updateTask(id("frontend"), "T1", { blockedBy: ["T1"] })).toEqual({
			ok: false,
			error: "T1 cannot wait for itself.",
		})
	})

	it("refuses a wait that closes a loop, spelling out the chain", () => {
		expect(registry.updateTask(id("frontend"), "T1", { blockedBy: ["T3"] })).toEqual({
			ok: false,
			error: "T1 cannot wait for T3: T3 waits for T2 waits for T1, so none of them could ever start.",
		})
		expect(registry.updateTask(id("frontend"), "T2", { blockedBy: ["T3"] })).toEqual({
			ok: false,
			error: "T2 cannot wait for T3: T3 waits for T2, so neither could ever start.",
		})

		const listed = registry.listTasks(id("frontend"))
		expect(listed.ok && listed.tasks.map((t) => t.blockedBy)).toEqual([undefined, ["T1"], ["T2"]])
	})

	it("follows the owner rule like every other change", () => {
		registry.updateTask(id("backend"), "T1", { status: "completed" })
		registry.claimTask(id("backend"), "T2")

		expect(registry.updateTask(id("frontend"), "T2", { blockedBy: [] })).toMatchObject({
			ok: false,
			error: expect.stringContaining('T2 is claimed by "backend"'),
		})
	})

	it("counts blocked_by alone as something to update", () => {
		expect(registry.updateTask(id("frontend"), "T1", {})).toEqual({
			ok: false,
			error: "Nothing to update: pass a status, a note, a title or blocked_by.",
		})
	})
})

describe("judging a write before it is made", () => {
	it("drafts an item under the id it gets, adds nothing until it is committed, and leaves a gap when it never is", () => {
		makeTeam()
		const drafted = registry.draftTask(id("backend"), "Define the API", "hand-off", null)

		expect(drafted).toMatchObject({ ok: true, task: { id: "T1", title: "Define the API", note: "hand-off" } })
		expect(registry.listTasks(id("backend"))).toEqual({ ok: true, tasks: [] })

		const next = registry.addTask(id("backend"), "Next")
		expect(next.ok && next.task.id).toBe("T2")
	})

	it("commits a draft, and refuses one whose member finished meanwhile or whose list filled", () => {
		makeTeam()
		const drafted = registry.draftTask(id("backend"), "Define the API")
		const late = registry.draftTask(id("frontend"), "Write the client")

		expect(drafted.ok && registry.commitTask(id("backend"), drafted.task)).toMatchObject({
			ok: true,
			task: { id: "T1" },
		})
		expect(drafted.ok && registry.commitTask(id("backend"), drafted.task)).toEqual({
			ok: false,
			error: "T1 could not be added; add it again.",
		})

		registry.markMemberFinished(id("frontend"), "done")
		expect(late.ok && registry.commitTask(id("frontend"), late.task)).toMatchObject({ ok: false })

		const filler = registry.draftTask(id("tester"), "Filler")
		const count = () => {
			const listed = registry.listTasks(id("tester"))
			return listed.ok ? listed.tasks.length : 0
		}
		while (count() < MAX_TEAM_TASKS) {
			registry.addTask(id("tester"), `Item ${count()}`)
		}
		expect(filler.ok && registry.commitTask(id("tester"), filler.task)).toEqual({
			ok: false,
			error: `The team task list is full (${MAX_TEAM_TASKS} items).`,
		})
	})

	it("previews an update exactly as it would apply, and changes nothing", () => {
		makeTeam()
		add("backend", "Define the API")
		registry.claimTask(id("backend"), "T1")

		const preview = registry.previewUpdate(id("backend"), "T1", { status: "completed", note: "in api.md" })

		expect(preview).toMatchObject({
			ok: true,
			task: { id: "T1", status: "completed", owner: "backend", note: "in api.md" },
			before: { id: "T1", status: "in_progress", owner: "backend" },
		})
		expect(preview.ok && preview.before).not.toHaveProperty("note")
		const listed = registry.listTasks(id("backend"))
		expect(listed.ok && listed.tasks[0]).toMatchObject({ status: "in_progress" })
		expect(listed.ok && listed.tasks[0]).not.toHaveProperty("note")
	})

	it("previews a refusal as the update would refuse it", () => {
		makeTeam()
		add("backend", "Define the API")
		add("backend", "Write the client", ["T1"])

		expect<unknown>(registry.previewUpdate(id("backend"), "T2", { status: "completed" })).toEqual(
			registry.updateTask(id("backend"), "T2", { status: "completed" }),
		)
	})
})

describe("copies and persistence", () => {
	it("hands out copies: changing one changes nothing in the registry", () => {
		makeTeam()
		add("backend", "Define the API")
		const waiting = add("frontend", "Write the client", ["T1"])

		waiting.blockedBy!.push("T9")
		const listed = registry.listTasks(id("frontend"))
		if (listed.ok) {
			listed.tasks[1]!.blockedBy!.push("T8")
		}

		const again = registry.listTasks(id("frontend"))
		expect(again.ok && again.tasks[1]!.blockedBy).toEqual(["T1"])
	})


})

describe("how a waiting item reads", () => {
	it("says what it still waits for in the status cell, and nothing once it waits for nothing", () => {
		makeTeam()
		add("backend", "Define the API")
		add("backend", "Write the schema")
		const waiting = add("frontend", "Write the client", ["T1", "T2"])
		registry.updateTask(id("backend"), "T1", { status: "completed" })
		const listed = registry.listTasks(id("frontend"))
		const tasks = listed.ok ? listed.tasks : []

		expect(openTeamTaskBlockers(waiting, tasks)).toEqual(["T2"])
		expect(formatTeamTaskRow(tasks[2]!, tasks)).toBe("| T3 | Write the client | - | Pending, blocked by T2 |")
		expect(formatTeamTaskRow(tasks[2]!)).toBe("| T3 | Write the client | - | Pending |")

		registry.updateTask(id("backend"), "T2", { status: "completed" })
		const after = registry.listTasks(id("frontend"))
		expect(after.ok && formatTeamTaskRow(after.tasks[2]!, after.tasks)).toBe(
			"| T3 | Write the client | - | Pending |",
		)
	})

	it("shows it in the environment block and the orchestrator's record", () => {
		const snapshot = makeTeam(["backend", "frontend"])
		add("backend", "Define the API")
		add("frontend", "Write the client", ["T1"])
		const team = registry.getTeam(snapshot.teamId)!

		expect(formatTeamEnvironmentSection(team, id("frontend"))).toContain(
			"| T2 | Write the client | - | Pending, blocked by T1 |",
		)
		expect(formatTeamAppendix(team)).toContain("- [ ] T2 Write the client [blocked by T1]")
	})
})
