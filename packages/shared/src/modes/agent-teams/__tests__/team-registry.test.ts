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
// Ported from the Coding Agent (src/core/agent-teams/__tests__/TeamRegistry.spec.ts)

import { TEAM_BROADCAST_RECIPIENT, type TeamSnapshot } from "../types.ts"

import {
	TeamRegistry,
	teamRegistry,
	assignMemberNames,
	briefOf,
	TEAM_SYSTEM_SENDER,
	MAX_TEAM_MEMBERS,
	MAX_TEAM_MESSAGE_LENGTH,
	MAX_TEAM_MESSAGE_LOG,
	MAX_TEAM_TASKS,
	MAX_TEAM_TASK_NOTE_LENGTH,
	MAX_TEAM_TASK_TITLE_LENGTH,
	type TeamMessageRecord,
	type TeamWaker,
	type WaitOutcome,
} from "../team-registry.ts"

/**
 * Adversarial spec for the Agent Teams registry. Every test builds its own
 * `TeamRegistry`, so nothing leaks between tests or into the specs of the
 * tools, the provider and Task that share the `teamRegistry` singleton.
 */

let registry: TeamRegistry

beforeEach(() => {
	registry = new TeamRegistry()
})

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

/** A team whose members are named exactly as given, with task ids "<prefix><name>-id". */
function makeTeam(
	names: string[] = ["backend", "frontend", "tester"],
	options: { parent?: string; owner?: object; prefix?: string } = {},
) {
	const parentTaskId = options.parent ?? "parent"
	const prefix = options.prefix ?? ""
	const id = (name: string) => `${prefix}${name}-id`
	const snapshot = registry.createTeam({
		parentTaskId,
		owner: options.owner,
		members: names.map((name) => ({ taskId: id(name), name, mode: "code", message: `Build the ${name}.` })),
	})
	return { snapshot, id, parentTaskId }
}

/** Settlement of a promise, observable without awaiting it. */
function track<T extends WaitOutcome>(promise: Promise<T>) {
	const state: { settled: boolean; value?: T } = { settled: false }
	void promise.then((value) => {
		state.settled = true
		state.value = value
	})
	return state
}

/** Live blocked waiters (private state: a leak here would pin resolvers forever). */
function waiterCount(target: TeamRegistry = registry): number {
	return (target as unknown as { waiters: Map<string, Set<unknown>> }).waiters.size
}

/** An AbortSignal that counts the "abort" listeners still attached to it. */
function countedSignal() {
	const controller = new AbortController()
	const add = vi.spyOn(controller.signal, "addEventListener")
	const remove = vi.spyOn(controller.signal, "removeEventListener")
	const count = (spy: typeof add | typeof remove) => spy.mock.calls.filter(([type]) => type === "abort").length
	return {
		controller,
		signal: controller.signal,
		/** Listeners added minus listeners removed. */
		attached: () => count(add) - count(remove),
	}
}

async function flush() {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve()
	}
}

describe("teamRegistry singleton", () => {
	it("is a TeamRegistry", () => {
		expect(teamRegistry).toBeInstanceOf(TeamRegistry)
	})
})

describe("assignMemberNames", () => {
	it("sanitises requested names to kebab-case", () => {
		expect(
			assignMemberNames([
				{ name: "Backend API", mode: "code" },
				{ name: "  --Front_End!! ", mode: "code" },
				{ name: "v2.Migrations", mode: "code" },
			]),
		).toEqual(["backend-api", "front-end", "v2-migrations"])
	})

	it.each(["all", "ALL", "system", "you", "everyone", "orchestrator", " Everyone "])(
		'never hands out the reserved address "%s"',
		(name) => {
			const [assigned] = assignMemberNames([{ name, mode: "code" }])
			expect(assigned).toBe(`${name.trim().toLowerCase()}-agent`)
		},
	)

	it("suffixes a mode name that is reserved, but not a numbered one", () => {
		expect(assignMemberNames([{ mode: "orchestrator" }, { mode: "code" }])).toEqual(["orchestrator-agent", "code"])
		expect(assignMemberNames([{ mode: "orchestrator" }, { mode: "orchestrator" }])).toEqual([
			"orchestrator-1",
			"orchestrator-2",
		])
	})

	it("de-duplicates requested names in order", () => {
		expect(
			assignMemberNames([
				{ name: "api", mode: "code" },
				{ name: "API", mode: "code" },
				{ name: "api", mode: "code" },
			]),
		).toEqual(["api", "api-2", "api-3"])
	})

	it("numbers a repeated mode from 1, leaving a single mode bare", () => {
		expect(assignMemberNames([{ mode: "code" }, { mode: "code" }, { mode: "chat" }])).toEqual([
			"code-1",
			"code-2",
			"chat",
		])
	})

	it.each([[""], [null], [undefined], ["!!!"], ["   "], ["日本語"], [42 as unknown as string]])(
		"falls back to the mode for an empty or garbage name (%j)",
		(name) => {
			expect(
				assignMemberNames([
					{ name, mode: "Plan" },
					{ name: "docs", mode: "code" },
				]),
			).toEqual(["plan", "docs"])
		},
	)

	it.each(["null", "NULL", " null ", '"null"'])(
		'reads the literal name %j as "no name", not as a teammate called null',
		(name) => {
			// A strict-schema provider that cannot emit JSON null for a
			// ["string","null"] field sends the string instead.
			expect(
				assignMemberNames([
					{ name, mode: "code" },
					{ name, mode: "code" },
				]),
			).toEqual(["code-1", "code-2"])
		},
	)

	it('keeps a name that merely contains "null"', () => {
		expect(assignMemberNames([{ name: "null-check", mode: "code" }])).toEqual(["null-check"])
	})

	it('counts garbage names with the unnamed members of their mode ("code-1", "code-2")', () => {
		expect(assignMemberNames([{ name: "???", mode: "code" }, { mode: "code" }])).toEqual(["code-1", "code-2"])
	})

	it('names a member with neither a usable name nor mode "member"', () => {
		expect(assignMemberNames([{ mode: "" }, { name: "%%", mode: "***" }])).toEqual(["member-1", "member-2"])
	})

	it("gives a requested name priority over an unnamed sibling's mode name", () => {
		// The orchestrator wrote "code" into the assignments; the unnamed member
		// earlier in the list must not take that address.
		expect(assignMemberNames([{ mode: "code" }, { name: "code", mode: "chat" }])).toEqual(["code-2", "code"])
		expect(assignMemberNames([{ name: "code-1", mode: "chat" }, { mode: "code" }, { mode: "code" }])).toEqual([
			"code-1",
			"code-2",
			"code-3",
		])
	})

	it("caps every name at 32 characters, suffixes included", () => {
		const long = "a".repeat(50)
		const names = assignMemberNames([
			{ name: long, mode: "code" },
			{ name: long, mode: "code" },
			{ mode: "m".repeat(40) },
			{ mode: "m".repeat(40) },
		])
		expect(names[0]).toBe("a".repeat(32))
		expect(names[1]).toBe(`${"a".repeat(30)}-2`)
		expect(names[2]).toBe(`${"m".repeat(30)}-1`)
		expect(names[3]).toBe(`${"m".repeat(30)}-2`)
		for (const name of names) {
			expect(name.length).toBeLessThanOrEqual(32)
		}
	})

	it("never leaves a trailing dash where the cap cuts", () => {
		const [name] = assignMemberNames([{ name: `${"a".repeat(31)} b`, mode: "code" }])
		expect(name).toBe("a".repeat(31))
	})

	it("always returns unique, non-reserved, kebab-case names", () => {
		const specs = [
			{ name: "all", mode: "code" },
			{ name: "all-agent", mode: "code" },
			{ mode: "code" },
			{ name: "code", mode: "code" },
			{ name: "", mode: "code" },
		]
		const names = assignMemberNames(specs)
		expect(new Set(names).size).toBe(names.length)
		for (const name of names) {
			expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
			expect(["all", "system", "you", "everyone", "orchestrator"]).not.toContain(name)
		}
		// Deterministic: the tool layer reports these names before the provider
		// creates the team from the same specs.
		expect(assignMemberNames(specs)).toEqual(names)
	})
})

describe("briefOf", () => {
	it("takes the first non-empty line and strips markdown markers", () => {
		expect(briefOf("\n\n## Build the API\nYou own src/server.")).toBe("Build the API")
		expect(briefOf("> - * Quote bullet")).toBe("Quote bullet")
		expect(briefOf("---\r\nReal first line\r\nsecond")).toBe("Real first line")
		expect(briefOf("   \r   \rafter bare CRs")).toBe("after bare CRs")
	})

	it("truncates to the limit with an ellipsis", () => {
		const brief = briefOf("x".repeat(500))
		expect(brief).toHaveLength(160)
		expect(brief.endsWith("…")).toBe(true)
		expect(briefOf("abcdef", 4)).toBe("abc…")
		expect(briefOf("abcd", 4)).toBe("abcd")
	})

	it("is empty for an empty or whitespace message", () => {
		expect(briefOf("")).toBe("")
		expect(briefOf("  \n \n")).toBe("")
	})
})

describe("createTeam", () => {
	const spec = (taskId: string) => ({ taskId, mode: "code", message: "work" })

	it.each([[0], [1], [MAX_TEAM_MEMBERS + 1]])("refuses a team of %i members", (count) => {
		const members = Array.from({ length: count }, (_, i) => spec(`m${i}`))
		expect(() => registry.createTeam({ parentTaskId: "p", members })).toThrow(/\[TeamRegistry\]/)
		expect(registry.activeTeams()).toEqual([])
	})

	it("accepts 2 and 5 members", () => {
		registry.createTeam({ parentTaskId: "p2", members: [spec("a"), spec("b")] })
		registry.createTeam({ parentTaskId: "p5", members: ["c", "d", "e", "f", "g"].map(spec) })
		expect(registry.activeTeams().map((t) => t.members.length)).toEqual([2, 5])
	})

	it("refuses duplicate member task ids", () => {
		expect(() => registry.createTeam({ parentTaskId: "p", members: [spec("a"), spec("a")] })).toThrow(
			/duplicate member task id/,
		)
	})

	it("refuses the parent as one of its own members", () => {
		expect(() => registry.createTeam({ parentTaskId: "a", members: [spec("a"), spec("b")] })).toThrow(/parent/)
	})

	it("leaves the parent's current team alone when the new one is refused", () => {
		const { snapshot } = makeTeam()
		expect(() => registry.createTeam({ parentTaskId: "parent", members: [spec("x")] })).toThrow()
		expect(registry.getTeam(snapshot.teamId)?.status).toBe("active")
	})

	it("returns an active snapshot with named, running members and briefs", () => {
		const snapshot = registry.createTeam({
			parentTaskId: "p",
			members: [
				{ taskId: "a", name: "Backend", mode: "code", message: "# Add GET /api/users\nDetails." },
				{ taskId: "b", mode: "chat", message: "Review the API." },
			],
		})

		expect(snapshot).toMatchObject({
			parentTaskId: "p",
			status: "active",
			tasks: [],
			messages: [],
			members: [
				{ taskId: "a", name: "backend", mode: "code", brief: "Add GET /api/users", status: "running" },
				{ taskId: "b", name: "chat", mode: "chat", brief: "Review the API.", status: "running" },
			],
		})
		expect(snapshot.teamId).toEqual(expect.any(String))
		expect(registry.isTeamMember("a")).toBe(true)
		expect(registry.isTeamMember("p")).toBe(false)
		expect<unknown>(registry.membershipOf("a")).toEqual({
			teamId: snapshot.teamId,
			parentTaskId: "p",
			self: snapshot.members[0],
			teammates: [snapshot.members[1]],
		})
	})

	it("gives every team a distinct id", () => {
		const one = makeTeam(["a", "b"], { parent: "p1", prefix: "1-" }).snapshot
		const two = makeTeam(["a", "b"], { parent: "p2", prefix: "2-" }).snapshot
		expect(one.teamId).not.toBe(two.teamId)
	})

	it("dissolves the parent's previous team when it fans out again", () => {
		const first = makeTeam(["backend", "frontend"], { prefix: "old-" })
		const second = makeTeam(["api", "ui"], { prefix: "new-" })

		expect(registry.getTeam(first.snapshot.teamId)).toMatchObject({
			status: "cancelled",
			members: [{ status: "stopped" }, { status: "stopped" }],
		})
		expect(registry.isTeamMember(first.id("backend"))).toBe(false)
		expect(registry.isTeamMember(second.id("api"))).toBe(true)
		expect(registry.snapshotForParent("parent")?.teamId).toBe(second.snapshot.teamId)
		expect(registry.activeTeams().map((t) => t.teamId)).toEqual([second.snapshot.teamId])
	})

	it("re-indexes a member that joins another team, dissolving its old one", () => {
		const a = registry.createTeam({ parentTaskId: "pa", members: [spec("x"), spec("y")] })
		const b = registry.createTeam({ parentTaskId: "pb", members: [spec("x"), spec("z")] })

		expect(registry.getTeam(a.teamId)?.status).toBe("cancelled")
		expect(registry.membershipOf("x")?.teamId).toBe(b.teamId)
		// Its old teammate is not carried over.
		expect(registry.isTeamMember("y")).toBe(false)
		expect(registry.snapshotForParent("pa")?.status).toBe("cancelled")
	})

	it("lets a member start a nested team of its own without leaving its team", () => {
		const outer = makeTeam(["backend", "frontend"])
		const inner = registry.createTeam({
			parentTaskId: outer.id("backend"),
			members: [spec("sub-1"), spec("sub-2")],
		})

		expect(registry.membershipOf(outer.id("backend"))?.teamId).toBe(outer.snapshot.teamId)
		expect(registry.membershipOf("sub-1")?.teamId).toBe(inner.teamId)
	})
})

describe("sendMessage", () => {
	it("delivers a direct message to exactly one teammate", () => {
		const { id } = makeTeam()
		const sent = registry.sendMessage(id("backend"), "frontend", "  GET /api/users returns { items }.  ")

		expect(sent).toMatchObject({
			ok: true,
			recipients: ["frontend"],
			message: { id: "M1", from: "backend", to: "frontend", text: "GET /api/users returns { items }." },
		})
		expect(registry.unreadCount(id("frontend"))).toBe(1)
		expect(registry.unreadCount(id("tester"))).toBe(0)
		expect(registry.unreadCount(id("backend"))).toBe(0)
	})

	it("numbers messages M1, M2, ... per team", () => {
		const { id } = makeTeam()
		registry.sendMessage(id("backend"), "frontend", "one")
		const second = registry.sendMessage(id("frontend"), "backend", "two")
		expect(second.ok && second.message.id).toBe("M2")
	})

	it.each(["all", "ALL", " everyone ", "*", "@all"])('broadcasts to every running teammate with "%s"', (to) => {
		const { id } = makeTeam()
		const sent = registry.sendMessage(id("backend"), to, "Schema v2 is in.")

		expect(sent).toMatchObject({ ok: true, recipients: ["frontend", "tester"], message: { to: "all" } })
		expect(registry.unreadCount(id("frontend"))).toBe(1)
		expect(registry.unreadCount(id("tester"))).toBe(1)
		expect(registry.unreadCount(id("backend"))).toBe(0)
	})

	it("skips finished teammates on a broadcast", () => {
		const { id } = makeTeam()
		registry.markMemberFinished(id("tester"))
		const sent = registry.sendMessage(id("backend"), "all", "hi")
		expect(sent).toMatchObject({ ok: true, recipients: ["frontend"] })
	})

	it.each(["all", "everyone", "*"])('labels a "%s" broadcast that reaches one teammate as a broadcast', (to) => {
		const { id } = makeTeam(["backend", "frontend"])
		const sent = registry.sendMessage(id("backend"), to, "hi")
		expect(sent).toMatchObject({ ok: true, recipients: ["frontend"], message: { to: TEAM_BROADCAST_RECIPIENT } })
		expect(registry.takeUnread(id("frontend"))[0]!.to).toBe(TEAM_BROADCAST_RECIPIENT)
	})

	it("refuses a broadcast when nobody else is running", () => {
		const { id } = makeTeam(["backend", "frontend"])
		registry.markMemberFinished(id("frontend"))
		expect(registry.sendMessage(id("backend"), "all", "hi")).toEqual({
			ok: false,
			error: "Every teammate has already finished; nobody is left to receive this.",
		})
	})

	it.each(["FRONTEND", " Frontend ", "@frontend", '"frontend"'])("matches the recipient %j loosely", (to) => {
		const { id } = makeTeam()
		expect(registry.sendMessage(id("backend"), to, "hi")).toMatchObject({ ok: true, recipients: ["frontend"] })
	})

	it("matches a spaced spelling of a kebab-case name", () => {
		const { id } = makeTeam(["backend", "front-end"])
		expect(registry.sendMessage(id("backend"), "Front End", "hi")).toMatchObject({
			ok: true,
			recipients: ["front-end"],
		})
	})

	it("lists the teammates (not the sender) when the recipient is unknown", () => {
		const { id } = makeTeam()
		registry.markMemberFinished(id("tester"))
		const sent = registry.sendMessage(id("backend"), "designer", "hi")

		expect(sent.ok).toBe(false)
		const error = !sent.ok ? sent.error : ""
		expect(error).toBe(
			'No teammate is named "designer". Teammates: "frontend", "tester" (finished), or "all" for everyone.',
		)
	})

	it("refuses a message to yourself, whatever the case", () => {
		const { id } = makeTeam()
		for (const to of ["backend", "BACKEND"]) {
			expect(registry.sendMessage(id("backend"), to, "hi")).toEqual({
				ok: false,
				error: "You cannot message yourself.",
			})
		}
	})

	it("refuses a finished or stopped recipient", () => {
		const { id } = makeTeam()
		registry.markMemberFinished(id("frontend"))
		registry.markMemberStopped(id("tester"))

		const finished = registry.sendMessage(id("backend"), "frontend", "hi")
		const stopped = registry.sendMessage(id("backend"), "tester", "hi")
		expect(!finished.ok && finished.error).toBe(
			'"frontend" has already finished and reported to the orchestrator; it can no longer receive messages.',
		)
		expect(!stopped.ok && stopped.error).toBe(
			'"tester" has already been stopped; it can no longer receive messages.',
		)
	})

	it.each(["", "   ", "\n\t "])("refuses empty text %j", (text) => {
		const { id } = makeTeam()
		expect(registry.sendMessage(id("backend"), "frontend", text)).toEqual({
			ok: false,
			error: "The message is empty.",
		})
	})

	it("accepts exactly the size limit (after trimming) and refuses one more", () => {
		const { id } = makeTeam()
		const atLimit = `  ${"x".repeat(MAX_TEAM_MESSAGE_LENGTH)}  `
		expect(registry.sendMessage(id("backend"), "frontend", atLimit).ok).toBe(true)

		const over = registry.sendMessage(id("backend"), "frontend", "x".repeat(MAX_TEAM_MESSAGE_LENGTH + 1))
		expect(over.ok).toBe(false)
		expect(!over.ok && over.error).toContain(`limit is ${MAX_TEAM_MESSAGE_LENGTH}`)
		expect(registry.unreadCount(id("frontend"))).toBe(1)
	})

	it("refuses a sender that has finished, and a non-member", () => {
		const { id } = makeTeam()
		registry.markMemberFinished(id("backend"))
		expect(registry.sendMessage(id("backend"), "frontend", "late")).toEqual({
			ok: false,
			error: "You have already finished; you can no longer message the team.",
		})
		expect(registry.sendMessage("stranger", "frontend", "hi")).toEqual({
			ok: false,
			error: "You are not a member of an active agent team.",
		})
	})

	it("tells a stopped sender it was stopped, not that it finished", () => {
		// A member the user stopped can be resumed; "You have already finished"
		// would be untrue, and reads as permission to wrap up.
		const { id } = makeTeam()
		registry.markMemberStopped(id("backend"))
		expect(registry.sendMessage(id("backend"), "frontend", "back again")).toEqual({
			ok: false,
			error: "You were stopped; you can no longer message the team.",
		})
		expect(registry.addTask(id("backend"), "x")).toEqual({
			ok: false,
			error: "You were stopped; you can no longer change the team task list.",
		})
	})

	it("keeps the log bounded but keeps numbering and queued mail intact", () => {
		const { id } = makeTeam(["backend", "frontend"])
		for (let i = 0; i < MAX_TEAM_MESSAGE_LOG + 5; i++) {
			registry.sendMessage(id("backend"), "frontend", `m${i}`)
		}
		const snapshot = registry.snapshotForParent("parent")!
		expect(snapshot.messages).toHaveLength(MAX_TEAM_MESSAGE_LOG)
		expect(snapshot.messages[0]!.id).toBe("M6")
		expect(snapshot.messages.at(-1)!.id).toBe(`M${MAX_TEAM_MESSAGE_LOG + 5}`)
		// The mailbox is not the log: nothing unread is lost to the cap.
		expect(registry.unreadCount(id("frontend"))).toBe(MAX_TEAM_MESSAGE_LOG + 5)
	})
})

describe("mailboxes", () => {
	it("drains oldest first, destructively", () => {
		const { id } = makeTeam()
		registry.sendMessage(id("backend"), "frontend", "first")
		registry.sendMessage(id("tester"), "all", "second")
		registry.sendMessage(id("backend"), "frontend", "third")

		expect(registry.unreadCount(id("frontend"))).toBe(3)
		expect(registry.takeUnread(id("frontend")).map((m) => m.text)).toEqual(["first", "second", "third"])
		expect(registry.unreadCount(id("frontend"))).toBe(0)
		expect(registry.takeUnread(id("frontend"))).toEqual([])
	})

	it("keeps each member's mailbox separate", () => {
		const { id } = makeTeam()
		registry.sendMessage(id("backend"), "all", "to everyone")
		registry.takeUnread(id("frontend"))
		expect(registry.takeUnread(id("tester")).map((m) => m.text)).toEqual(["to everyone"])
	})

	it("reports nothing for a non-member", () => {
		expect(registry.unreadCount("nobody")).toBe(0)
		expect(registry.takeUnread("nobody")).toEqual([])
	})
})

describe("waitForMessage", () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	it("resolves at once when mail is already waiting, arming nothing", async () => {
		const { id } = makeTeam()
		registry.sendMessage(id("backend"), "frontend", "already here")
		const { signal, attached } = countedSignal()

		await expect(registry.waitForMessage(id("frontend"), { timeoutMs: 1000, signal })).resolves.toBe("message")
		expect(vi.getTimerCount()).toBe(0)
		expect(attached()).toBe(0)
		expect(waiterCount()).toBe(0)
		// Waiting is read-only: the caller drains.
		expect(registry.unreadCount(id("frontend"))).toBe(1)
	})

	it("wakes when a message arrives, and cleans up after itself", async () => {
		const { id } = makeTeam()
		const { signal, attached } = countedSignal()
		const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 180_000, signal }))

		await flush()
		expect(waiting.settled).toBe(false)
		expect(waiterCount()).toBe(1)
		expect(attached()).toBe(1)
		expect(vi.getTimerCount()).toBe(1)

		registry.sendMessage(id("backend"), "frontend", "reply")
		await flush()

		expect(waiting).toEqual({ settled: true, value: "message" })
		expect(waiterCount()).toBe(0)
		expect(attached()).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
	})

	it("is not woken by mail for someone else", async () => {
		const { id } = makeTeam()
		const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 1000 }))
		registry.sendMessage(id("backend"), "tester", "not for frontend")
		await flush()
		expect(waiting.settled).toBe(false)
	})

	it("times out after exactly timeoutMs", async () => {
		const { id } = makeTeam()
		const { signal, attached } = countedSignal()
		const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 5000, signal }))

		await vi.advanceTimersByTimeAsync(4999)
		expect(waiting.settled).toBe(false)
		await vi.advanceTimersByTimeAsync(1)

		expect(waiting).toEqual({ settled: true, value: "timeout" })
		expect(waiterCount()).toBe(0)
		expect(attached()).toBe(0)
	})

	it("resolves aborted when the signal aborts", async () => {
		const { id } = makeTeam()
		const { controller, signal, attached } = countedSignal()
		const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 5000, signal }))

		controller.abort()
		await flush()

		expect(waiting).toEqual({ settled: true, value: "aborted" })
		expect(waiterCount()).toBe(0)
		expect(attached()).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
	})

	it("says aborted for an already-aborted signal, even with mail waiting", async () => {
		const { id } = makeTeam()
		registry.sendMessage(id("backend"), "frontend", "waiting")
		const controller = new AbortController()
		controller.abort()

		await expect(
			registry.waitForMessage(id("frontend"), { timeoutMs: 1000, signal: controller.signal }),
		).resolves.toBe("aborted")
		expect(vi.getTimerCount()).toBe(0)
		// Nothing was drained on the aborted caller's behalf.
		expect(registry.unreadCount(id("frontend"))).toBe(1)
	})

	it("resolves dissolved when the team dissolves mid-wait", async () => {
		const { id } = makeTeam()
		const { signal, attached } = countedSignal()
		const waiting = registry.waitForMessage(id("frontend"), { timeoutMs: 5000, signal })

		registry.dissolveByParent("parent", "cancelled")

		await expect(waiting).resolves.toBe("dissolved")
		expect(waiterCount()).toBe(0)
		expect(attached()).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
	})

	it("resolves dissolved at once for a task on no team", async () => {
		await expect(registry.waitForMessage("nobody", { timeoutMs: 1000 })).resolves.toBe("dissolved")
		expect(vi.getTimerCount()).toBe(0)
	})

	it("resolves no_teammates at once when nobody else is running", async () => {
		const { id } = makeTeam(["backend", "frontend"])
		registry.markMemberFinished(id("backend"))
		registry.takeUnread(id("frontend"))

		await expect(registry.waitForMessage(id("frontend"), { timeoutMs: 1000 })).resolves.toBe("no_teammates")
		expect(vi.getTimerCount()).toBe(0)
	})

	it("hands the last teammate's finish notice to a waiter, then reports no_teammates", async () => {
		const { id } = makeTeam(["backend", "frontend"])
		const waiting = registry.waitForMessage(id("frontend"), { timeoutMs: 180_000 })

		registry.markMemberFinished(id("backend"), "API shipped.")

		await expect(waiting).resolves.toBe("message")
		const [notice] = registry.takeUnread(id("frontend"))
		expect(notice).toMatchObject({ from: TEAM_SYSTEM_SENDER, to: TEAM_BROADCAST_RECIPIENT })
		expect(notice!.text).toContain("API shipped.")
		await expect(registry.waitForMessage(id("frontend"), { timeoutMs: 180_000 })).resolves.toBe("no_teammates")
		expect(vi.getTimerCount()).toBe(0)
		expect(waiterCount()).toBe(0)
	})

	it("releases a member's own wait when it is stopped, and refuses a retired member's wait", async () => {
		const { id } = makeTeam()
		const waiting = registry.waitForMessage(id("frontend"), { timeoutMs: 180_000 })

		registry.markMemberStopped(id("frontend"))

		await expect(waiting).resolves.toBe("dissolved")
		await expect(registry.waitForMessage(id("frontend"), { timeoutMs: 180_000 })).resolves.toBe("dissolved")
		expect(vi.getTimerCount()).toBe(0)
	})

	it("wakes every concurrent waiter of a member exactly once", async () => {
		const { id } = makeTeam()
		const first = countedSignal()
		const second = countedSignal()
		const a = registry.waitForMessage(id("frontend"), { timeoutMs: 1000, signal: first.signal })
		const b = registry.waitForMessage(id("frontend"), { timeoutMs: 1000, signal: second.signal })
		expect(vi.getTimerCount()).toBe(2)

		registry.sendMessage(id("backend"), "frontend", "one")
		// A second wake, the timeout and an abort after the first wake must all
		// be no-ops for an already-settled waiter.
		registry.sendMessage(id("tester"), "frontend", "two")
		first.controller.abort()
		await vi.advanceTimersByTimeAsync(1000)

		await expect(Promise.all([a, b])).resolves.toEqual(["message", "message"])
		expect(first.attached()).toBe(0)
		expect(second.attached()).toBe(0)
		expect(waiterCount()).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
	})

	it("keeps waiters of different members independent", async () => {
		const { id } = makeTeam()
		const frontend = track(registry.waitForMessage(id("frontend"), { timeoutMs: 1000 }))
		const tester = track(registry.waitForMessage(id("tester"), { timeoutMs: 1000 }))

		registry.sendMessage(id("backend"), "tester", "for tester")
		await flush()

		expect(tester).toEqual({ settled: true, value: "message" })
		expect(frontend.settled).toBe(false)
		expect(waiterCount()).toBe(1)
		await vi.advanceTimersByTimeAsync(1000)
		expect(frontend).toEqual({ settled: true, value: "timeout" })
		expect(waiterCount()).toBe(0)
	})

	it.each([
		[Number.NaN, 0],
		[-50, 0],
	])("treats a timeout of %s as immediate", async (timeoutMs) => {
		const { id } = makeTeam()
		const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs }))
		await vi.advanceTimersByTimeAsync(0)
		expect(waiting).toEqual({ settled: true, value: "timeout" })
	})

	it("clamps an over-long timeout instead of letting Node fire it at once", async () => {
		const { id } = makeTeam()
		const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: Number.POSITIVE_INFINITY }))

		await vi.advanceTimersByTimeAsync(60_000)
		expect(waiting.settled).toBe(false)

		registry.sendMessage(id("backend"), "frontend", "eventually")
		await flush()
		expect(waiting).toEqual({ settled: true, value: "message" })
		expect(vi.getTimerCount()).toBe(0)
	})

	it("does not leak a waiter across a dissolve and re-creation of the same members", async () => {
		const first = makeTeam(["backend", "frontend"])
		const stale = registry.waitForMessage(first.id("frontend"), { timeoutMs: 1000 })

		// Re-created for the same parent with the same task ids.
		const second = makeTeam(["backend", "frontend"])
		await expect(stale).resolves.toBe("dissolved")

		const fresh = track(registry.waitForMessage(second.id("frontend"), { timeoutMs: 1000 }))
		registry.sendMessage(second.id("backend"), "frontend", "new team")
		await flush()
		expect(fresh).toEqual({ settled: true, value: "message" })
		expect(waiterCount()).toBe(0)
	})

	describe("with awaitFrom", () => {
		// team_message waits on the teammate it asked. Anything else the member
		// is sent meanwhile must neither end the wait nor be lost.

		it("does not resolve on mail already queued from someone else, and keeps it queued", async () => {
			const { id } = makeTeam()
			registry.sendMessage(id("tester"), "all", "starting the README section")
			const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend"] }))

			await flush()
			expect(waiting.settled).toBe(false)
			expect(waiterCount()).toBe(1)

			registry.sendMessage(id("backend"), "frontend", "the payload is { items }")
			await flush()

			expect(waiting).toEqual({ settled: true, value: "message" })
			expect(registry.takeUnread(id("frontend")).map((m) => m.from)).toEqual(["tester", "backend"])
			expect(waiterCount()).toBe(0)
			expect(vi.getTimerCount()).toBe(0)
		})

		it("resolves at once when the awaited member's mail is already queued", async () => {
			const { id } = makeTeam()
			registry.sendMessage(id("backend"), "frontend", "already answered")
			await expect(
				registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend"] }),
			).resolves.toBe("message")
			expect(vi.getTimerCount()).toBe(0)
		})

		it("is not ended by mail from others during the wait, and times out if the answer never comes", async () => {
			const { id } = makeTeam()
			const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 5000, awaitFrom: ["backend"] }))

			registry.sendMessage(id("tester"), "frontend", "unrelated")
			registry.sendMessage(id("tester"), "all", "also unrelated")
			await flush()
			expect(waiting.settled).toBe(false)

			await vi.advanceTimersByTimeAsync(5000)
			expect(waiting).toEqual({ settled: true, value: "timeout" })
			expect(registry.unreadCount(id("frontend"))).toBe(2)
			expect(waiterCount()).toBe(0)
		})

		it("ends when the awaited member finishes instead of answering, on its notice", async () => {
			const { id } = makeTeam()
			const waiting = registry.waitForMessage(id("frontend"), { timeoutMs: 180_000, awaitFrom: ["backend"] })

			registry.markMemberFinished(id("backend"), "API shipped at /api/v2.")

			await expect(waiting).resolves.toBe("message")
			const [notice] = registry.takeUnread(id("frontend"))
			expect(notice).toMatchObject({ from: TEAM_SYSTEM_SENDER })
			expect(notice!.text).toContain("API shipped at /api/v2.")
			expect(vi.getTimerCount()).toBe(0)
		})

		it("is not ended when a member it is NOT waiting on finishes", async () => {
			const { id } = makeTeam()
			const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend"] }))

			registry.markMemberFinished(id("tester"))
			await flush()

			expect(waiting.settled).toBe(false)
			expect(registry.unreadCount(id("frontend"))).toBe(1)
		})

		it("reports no_teammates when none of the awaited members is running, though others are", async () => {
			const { id } = makeTeam()
			registry.markMemberStopped(id("backend"))
			registry.takeUnread(id("frontend"))

			await expect(
				registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend"] }),
			).resolves.toBe("no_teammates")
			expect(vi.getTimerCount()).toBe(0)
		})

		it("resolves at once on the notice when the awaited member ended between the send and the wait", async () => {
			const { id } = makeTeam()
			registry.markMemberFinished(id("backend"), "done")

			await expect(
				registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend"] }),
			).resolves.toBe("message")
		})

		it("waits on several members: any one's answer ends it, and so does any one ending", async () => {
			const { id } = makeTeam(["backend", "frontend", "tester", "docs"])
			const answered = track(
				registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend", "tester"] }),
			)
			registry.sendMessage(id("docs"), "frontend", "not awaited")
			await flush()
			expect(answered.settled).toBe(false)
			registry.sendMessage(id("tester"), "frontend", "backend owns it")
			await flush()
			expect(answered).toEqual({ settled: true, value: "message" })

			registry.takeUnread(id("frontend"))
			const ended = registry.waitForMessage(id("frontend"), {
				timeoutMs: 1000,
				awaitFrom: ["backend", "tester"],
			})
			registry.markMemberStopped(id("backend"))
			await expect(ended).resolves.toBe("message")
		})

		it("treats an empty list as no filter", async () => {
			const { id } = makeTeam()
			registry.sendMessage(id("tester"), "frontend", "anything")
			await expect(registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: [] })).resolves.toBe(
				"message",
			)
		})

		it("is woken by requeued mail only when it comes from an awaited member", async () => {
			const { id } = makeTeam()
			registry.sendMessage(id("tester"), "frontend", "from tester")
			registry.sendMessage(id("backend"), "frontend", "from backend")
			const [fromTester, fromBackend] = registry.takeUnread(id("frontend"))

			const waiting = track(registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend"] }))
			registry.requeueUnread(id("frontend"), [fromTester!])
			await flush()
			expect(waiting.settled).toBe(false)

			registry.requeueUnread(id("frontend"), [fromBackend!])
			await flush()
			expect(waiting).toEqual({ settled: true, value: "message" })
			expect(registry.takeUnread(id("frontend")).map((m) => m.text)).toEqual(["from backend", "from tester"])
		})

		it("still ends with dissolved, aborted and a stopped self exactly as an unfiltered wait does", async () => {
			const { id } = makeTeam()
			const controller = new AbortController()
			const aborted = registry.waitForMessage(id("tester"), {
				timeoutMs: 1000,
				signal: controller.signal,
				awaitFrom: ["backend"],
			})
			const selfStopped = registry.waitForMessage(id("backend"), { timeoutMs: 1000, awaitFrom: ["tester"] })
			const onBackend = registry.waitForMessage(id("frontend"), { timeoutMs: 1000, awaitFrom: ["backend"] })

			controller.abort()
			registry.markMemberStopped(id("backend"))
			await expect(aborted).resolves.toBe("aborted")
			await expect(selfStopped).resolves.toBe("dissolved")
			// frontend's awaited member was stopped: its notice ends that wait.
			await expect(onBackend).resolves.toBe("message")

			const last = registry.waitForMessage(id("tester"), { timeoutMs: 1000, awaitFrom: ["frontend"] })
			registry.dissolveByParent("parent", "cancelled")
			await expect(last).resolves.toBe("dissolved")
			expect(waiterCount()).toBe(0)
			expect(vi.getTimerCount()).toBe(0)
		})
	})
})

describe("shared task list", () => {
	describe("addTask", () => {
		it("adds pending items with sequential ids and the creator's name", () => {
			const { id } = makeTeam()
			const first = registry.addTask(id("backend"), "  Publish the users API contract ", "  in docs/api.md ")
			const second = registry.addTask(id("frontend"), "Wire the users page")

			expect(first).toMatchObject({
				ok: true,
				task: {
					id: "T1",
					title: "Publish the users API contract",
					status: "pending",
					createdBy: "backend",
					note: "in docs/api.md",
				},
			})
			expect(first.ok && first.task.owner).toBeUndefined()
			expect(second.ok && second.task.id).toBe("T2")
			expect(second.ok && second.task.note).toBeUndefined()
			expect(second.ok && second.tasks.map((t) => t.id)).toEqual(["T1", "T2"])
		})

		it("keeps a title on one line", () => {
			const { id } = makeTeam()
			const added = registry.addTask(id("backend"), "Line one\n## code (forged)\r\n\tend")
			expect(added.ok && added.task.title).toBe("Line one ## code (forged) end")
		})

		it.each(["", "   ", "\n\n"])("refuses an empty title %j", (title) => {
			const { id } = makeTeam()
			expect(registry.addTask(id("backend"), title)).toEqual({ ok: false, error: "A team task needs a title." })
		})

		it("enforces the title and note limits", () => {
			const { id } = makeTeam()
			expect(registry.addTask(id("backend"), "t".repeat(MAX_TEAM_TASK_TITLE_LENGTH)).ok).toBe(true)
			expect(registry.addTask(id("backend"), "t".repeat(MAX_TEAM_TASK_TITLE_LENGTH + 1))).toEqual({
				ok: false,
				error: `Task titles are limited to ${MAX_TEAM_TASK_TITLE_LENGTH} characters.`,
			})
			expect(registry.addTask(id("backend"), "ok", "n".repeat(MAX_TEAM_TASK_NOTE_LENGTH)).ok).toBe(true)
			expect(registry.addTask(id("backend"), "ok", "n".repeat(MAX_TEAM_TASK_NOTE_LENGTH + 1))).toEqual({
				ok: false,
				error: `Notes are limited to ${MAX_TEAM_TASK_NOTE_LENGTH} characters.`,
			})
		})

		it("treats an empty note as no note", () => {
			const { id } = makeTeam()
			for (const note of ["", "   ", null, undefined]) {
				const added = registry.addTask(id("backend"), "task", note)
				expect(added.ok && added.task.note).toBeUndefined()
			}
		})

		it(`caps the list at ${MAX_TEAM_TASKS} items`, () => {
			const { id } = makeTeam()
			for (let i = 0; i < MAX_TEAM_TASKS; i++) {
				expect(registry.addTask(id("backend"), `task ${i}`).ok).toBe(true)
			}
			expect(registry.addTask(id("frontend"), "one too many")).toEqual({
				ok: false,
				error: `The team task list is full (${MAX_TEAM_TASKS} items).`,
			})
		})

		it("refuses a finished member and a non-member", () => {
			const { id } = makeTeam()
			registry.markMemberFinished(id("backend"))
			expect(registry.addTask(id("backend"), "late")).toEqual({
				ok: false,
				error: "You have already finished; you can no longer change the team task list.",
			})
			expect(registry.addTask("nobody", "x")).toEqual({
				ok: false,
				error: "You are not a member of an active agent team.",
			})
		})
	})

	describe("listTasks", () => {
		it("lists for any member, finished ones included, and refuses a non-member", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.markMemberFinished(id("backend"))

			expect(registry.listTasks(id("backend"))).toMatchObject({ ok: true, tasks: [{ id: "T1" }] })
			expect(registry.listTasks("nobody")).toEqual({
				ok: false,
				error: "You are not a member of an active agent team.",
			})
		})
	})

	describe("claimTask", () => {
		it("makes the item the claimer's and in progress", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "Write migration")
			expect(registry.claimTask(id("frontend"), "T1")).toMatchObject({
				ok: true,
				task: { id: "T1", owner: "frontend", status: "in_progress" },
			})
		})

		it.each(["T3", "t3", " T3 ", "3", "#3"])("resolves the id %j to T3", (given) => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.addTask(id("backend"), "two")
			registry.addTask(id("backend"), "three")
			const claimed = registry.claimTask(id("frontend"), given)
			expect(claimed.ok && claimed.task.title).toBe("three")
		})

		it("names the existing ids for an unknown one", () => {
			const { id } = makeTeam()
			expect(registry.claimTask(id("backend"), "T1")).toEqual({
				ok: false,
				error: 'There is no team task "T1": the team task list is empty.',
			})
			registry.addTask(id("backend"), "one")
			registry.addTask(id("backend"), "two")
			expect(registry.claimTask(id("backend"), "T9")).toEqual({
				ok: false,
				error: 'There is no team task "T9". Existing ids: T1, T2.',
			})
			expect(registry.claimTask(id("backend"), "  ")).toEqual({
				ok: false,
				error: "Pass the id of a team task. Existing ids: T1, T2.",
			})
		})

		it("refuses an item another running member holds", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.claimTask(id("backend"), "T1")
			expect(registry.claimTask(id("frontend"), "T1")).toEqual({
				ok: false,
				error: 'T1 is already claimed by "backend".',
			})
		})

		it("lets the holder re-claim its own item", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.claimTask(id("backend"), "T1")
			expect(registry.claimTask(id("backend"), "T1").ok).toBe(true)
		})

		it.each(["finished", "stopped"] as const)("lets anyone take an item whose holder has %s", (how) => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.claimTask(id("backend"), "T1")
			if (how === "finished") {
				registry.markMemberFinished(id("backend"))
			} else {
				registry.markMemberStopped(id("backend"))
			}
			expect(registry.claimTask(id("frontend"), "T1")).toMatchObject({
				ok: true,
				task: { owner: "frontend", status: "in_progress" },
			})
		})

		it("refuses a completed item", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.updateTask(id("backend"), "T1", { status: "completed" })
			expect(registry.claimTask(id("frontend"), "T1")).toEqual({ ok: false, error: "T1 is already completed." })
		})

		it("refuses a finished member", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.markMemberFinished(id("frontend"))
			expect(registry.claimTask(id("frontend"), "T1").ok).toBe(false)
		})
	})

	describe("updateTask", () => {
		it("lets only the owner change a claimed item while the owner is running", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.claimTask(id("backend"), "T1")

			expect(registry.updateTask(id("frontend"), "T1", { note: "hijack" })).toEqual({
				ok: false,
				error: 'T1 is claimed by "backend"; only its owner can update it. Message them instead.',
			})
			expect(registry.updateTask(id("backend"), "T1", { status: "completed", note: "done" })).toMatchObject({
				ok: true,
				task: { status: "completed", owner: "backend", note: "done" },
			})
		})

		it("lets anyone update an unclaimed item; a note alone does not claim it", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			const noted = registry.updateTask(id("frontend"), "T1", { note: "blocked on schema" })
			expect(noted.ok && noted.task.owner).toBeUndefined()
			expect(noted.ok && noted.task.status).toBe("pending")
		})

		it("makes starting or finishing an item yours, and pending releases it", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")

			expect(registry.updateTask(id("frontend"), "T1", { status: "in_progress" })).toMatchObject({
				ok: true,
				task: { status: "in_progress", owner: "frontend" },
			})
			const released = registry.updateTask(id("frontend"), "T1", { status: "pending" })
			expect(released.ok && released.task.owner).toBeUndefined()
			expect(released.ok && released.task.status).toBe("pending")
			expect(registry.updateTask(id("tester"), "T1", { status: "completed" })).toMatchObject({
				ok: true,
				task: { status: "completed", owner: "tester" },
			})
		})

		it("lets a teammate reopen an item completed by a member that has finished", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			registry.updateTask(id("backend"), "T1", { status: "completed" })
			registry.markMemberFinished(id("backend"))

			expect(registry.updateTask(id("frontend"), "T1", { status: "in_progress" })).toMatchObject({
				ok: true,
				task: { status: "in_progress", owner: "frontend" },
			})
		})

		it.each(["done", "blocked", "PENDINGX"])('refuses the unknown status "%s"', (status) => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			expect(registry.updateTask(id("backend"), "T1", { status: status as never })).toEqual({
				ok: false,
				error: `Unknown status "${status}". Use pending, in_progress or completed.`,
			})
		})

		it.each(["In Progress", "in-progress", " IN_PROGRESS "])("accepts the spelling %j of in_progress", (status) => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			expect(registry.updateTask(id("backend"), "T1", { status: status as never })).toMatchObject({
				ok: true,
				task: { status: "in_progress" },
			})
		})

		it("refuses an update that changes nothing, treating empty strings as absent", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			const nothing = { ok: false, error: "Nothing to update: pass a status, a note, a title or blocked_by." }

			expect<unknown>(registry.updateTask(id("backend"), "T1", {})).toEqual(nothing)
			expect<unknown>(registry.updateTask(id("backend"), "T1", { status: null, note: null, title: null })).toEqual(nothing)
			expect<unknown>(
				registry.updateTask(id("backend"), "T1", { status: "" as never, note: "  ", title: " \n " }),
			).toEqual(nothing)
		})

		it("renames on one line and enforces the limits", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")
			expect(registry.updateTask(id("backend"), "T1", { title: " Two\nlines " })).toMatchObject({
				ok: true,
				task: { title: "Two lines" },
			})
			expect(
				registry.updateTask(id("backend"), "T1", { title: "t".repeat(MAX_TEAM_TASK_TITLE_LENGTH + 1) }).ok,
			).toBe(false)
			expect(
				registry.updateTask(id("backend"), "T1", { note: "n".repeat(MAX_TEAM_TASK_NOTE_LENGTH + 1) }),
			).toEqual({ ok: false, error: `Notes are limited to ${MAX_TEAM_TASK_NOTE_LENGTH} characters.` })
		})

		it("never half-applies a refused update", () => {
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one", "original")
			const before = registry.listTasks(id("backend"))

			expect(
				registry.updateTask(id("backend"), "T1", {
					title: "renamed",
					status: "completed",
					note: "n".repeat(MAX_TEAM_TASK_NOTE_LENGTH + 1),
				}).ok,
			).toBe(false)
			expect(
				registry.updateTask(id("backend"), "T1", {
					title: "t".repeat(MAX_TEAM_TASK_TITLE_LENGTH + 1),
					note: "fine",
					status: "completed",
				}).ok,
			).toBe(false)
			expect(registry.listTasks(id("backend"))).toEqual(before)
		})

		it("bumps updatedAt, and only on success", () => {
			vi.useFakeTimers()
			vi.setSystemTime(1_000)
			const { id } = makeTeam()
			registry.addTask(id("backend"), "one")

			vi.setSystemTime(2_000)
			registry.updateTask(id("backend"), "T1", { status: "bogus" as never })
			expect(registry.listTasks(id("backend"))).toMatchObject({ tasks: [{ createdAt: 1_000, updatedAt: 1_000 }] })

			registry.updateTask(id("backend"), "T1", { note: "moved" })
			expect(registry.listTasks(id("backend"))).toMatchObject({ tasks: [{ createdAt: 1_000, updatedAt: 2_000 }] })
		})

		it("reports an unknown id like claim does", () => {
			const { id } = makeTeam()
			expect(registry.updateTask(id("backend"), "T4", { status: "completed" })).toEqual({
				ok: false,
				error: 'There is no team task "T4": the team task list is empty.',
			})
		})
	})
})

describe("markMemberFinished / markMemberStopped", () => {
	it("releases the member's in-progress claims with a note, leaving other items alone", () => {
		const { id } = makeTeam()
		registry.addTask(id("backend"), "claimed")
		registry.addTask(id("backend"), "claimed with note", "half done")
		registry.addTask(id("backend"), "completed")
		registry.addTask(id("backend"), "someone else's")
		registry.claimTask(id("backend"), "T1")
		registry.claimTask(id("backend"), "T2")
		registry.updateTask(id("backend"), "T3", { status: "completed" })
		registry.claimTask(id("frontend"), "T4")

		registry.markMemberFinished(id("backend"))

		const { tasks } = registry.snapshotForParent("parent")!
		expect(tasks[0]).toMatchObject({ status: "pending", note: "Released: backend finished" })
		expect(tasks[0]!.owner).toBeUndefined()
		expect(tasks[1]).toMatchObject({ status: "pending", note: "half done (released: backend finished)" })
		expect(tasks[2]).toMatchObject({ status: "completed", owner: "backend" })
		expect(tasks[3]).toMatchObject({ status: "in_progress", owner: "frontend" })
	})

	it("keeps a released note inside the note limit, trimming the old text and never the marker", () => {
		const { id } = makeTeam()
		registry.addTask(id("backend"), "long note", "x".repeat(MAX_TEAM_TASK_NOTE_LENGTH))
		registry.claimTask(id("backend"), "T1")

		registry.markMemberFinished(id("backend"))

		const note = registry.snapshotForParent("parent")!.tasks[0]!.note!
		expect(note.length).toBeLessThanOrEqual(MAX_TEAM_TASK_NOTE_LENGTH)
		expect(note.endsWith(" (released: backend finished)")).toBe(true)
	})

	it("tells the running teammates, with the summary gist and the released ids", () => {
		const { id } = makeTeam()
		registry.addTask(id("backend"), "one")
		registry.claimTask(id("backend"), "T1")
		registry.markMemberStopped(id("tester"))
		registry.takeUnread(id("frontend"))

		registry.markMemberFinished(id("backend"), `  ${"s".repeat(700)}  `)

		const [notice] = registry.takeUnread(id("frontend"))
		expect(notice).toMatchObject({ from: TEAM_SYSTEM_SENDER, to: TEAM_BROADCAST_RECIPIENT })
		expect(notice!.text).toBe(
			`"backend" has finished and reported to the orchestrator; it can no longer receive messages. Its summary: ${"s".repeat(599)}… Released its unfinished team tasks back to pending: T1.`,
		)
		// The stopped teammate is not running, so it gets nothing.
		expect(registry.unreadCount(id("tester"))).toBe(0)
	})

	it("words a stop differently and adds no summary", () => {
		const { id } = makeTeam()
		registry.markMemberStopped(id("backend"))
		expect(registry.takeUnread(id("frontend"))[0]!.text).toBe(
			'"backend" was stopped; it can no longer receive messages.',
		)
	})

	it("keeps a trimmed, capped result summary on the member", () => {
		const { id } = makeTeam()
		registry.markMemberFinished(id("backend"), `  ${"r".repeat(2000)}  `)
		registry.markMemberFinished(id("frontend"), "   ")

		const members = registry.snapshotForParent("parent")!.members
		expect(members[0]!.resultSummary).toHaveLength(1500)
		expect(members[0]!.resultSummary!.endsWith("…")).toBe(true)
		expect(members[1]!.resultSummary).toBeUndefined()
	})

	it("drops the retired member's unread mail but keeps it on the team", () => {
		const { id } = makeTeam()
		registry.sendMessage(id("frontend"), "backend", "unread")
		registry.markMemberFinished(id("backend"))

		expect(registry.unreadCount(id("backend"))).toBe(0)
		expect(registry.isTeamMember(id("backend"))).toBe(true)
		expect(registry.membershipOf(id("backend"))?.self.status).toBe("finished")
		expect(registry.membershipOf(id("frontend"))?.teammates[0]!.status).toBe("finished")
	})

	describe("mail the retiring member never read", () => {
		// Its senders were told "Message M4 sent", and the orchestrator's record
		// listed it as exchanged. Neither may go on believing it arrived.

		it("tells each running sender, privately, which of its messages were not delivered", () => {
			const { id } = makeTeam()
			const direct = registry.sendMessage(id("frontend"), "backend", "rename userId -> accountId")
			const broadcast = registry.sendMessage(id("tester"), "all", "tests moved to e2e/")

			registry.markMemberFinished(id("backend"))

			const frontendMail = registry.takeUnread(id("frontend"))
			// The general notice first, then the private one. The broadcast
			// from tester also reached frontend and stays there as ordinary mail.
			expect(frontendMail.map((m) => [m.from, m.to])).toEqual([
				["tester", "all"],
				[TEAM_SYSTEM_SENDER, TEAM_BROADCAST_RECIPIENT],
				[TEAM_SYSTEM_SENDER, "frontend"],
			])
			expect(frontendMail[2]!.text).toBe(
				`Your message ${direct.ok && direct.message.id} was NOT delivered to "backend": it finished before reading it, so nothing in it was acted on.`,
			)
			const testerNotices = registry.takeUnread(id("tester")).filter((m) => m.to === "tester")
			expect(testerNotices.map((m) => m.text)).toEqual([
				`Your message ${broadcast.ok && broadcast.message.id} was NOT delivered to "backend": it finished before reading it, so nothing in it was acted on.`,
			])
		})

		it("names every dropped id in one notice, and says stopped for a stopped member", () => {
			const { id } = makeTeam()
			registry.sendMessage(id("frontend"), "backend", "one")
			registry.sendMessage(id("frontend"), "backend", "two")
			registry.takeUnread(id("frontend"))

			registry.markMemberStopped(id("backend"))

			const notices = registry.takeUnread(id("frontend")).filter((m) => m.to === "frontend")
			expect(notices.map((m) => m.text)).toEqual([
				'Your messages M1, M2 were NOT delivered to "backend": it was stopped before reading them, so nothing in them was acted on.',
			])
		})

		it("says nothing about mail the member did read, or about system notices it never read", () => {
			const { id } = makeTeam()
			registry.sendMessage(id("frontend"), "backend", "read in time")
			registry.takeUnread(id("backend"))
			registry.markMemberStopped(id("tester"))
			expect(registry.unreadCount(id("backend"))).toBe(1)
			registry.takeUnread(id("frontend"))

			registry.markMemberFinished(id("backend"))

			expect(registry.takeUnread(id("frontend")).map((m) => m.to)).toEqual([TEAM_BROADCAST_RECIPIENT])
			expect(registry.snapshotForParent("parent")!.messages.some((m) => "undeliveredTo" in m)).toBe(false)
		})

		it("records who missed each message on the logged copy, even when the sender can no longer be told", () => {
			const { id } = makeTeam()
			registry.sendMessage(id("frontend"), "backend", "direct")
			registry.sendMessage(id("tester"), "all", "broadcast")
			registry.markMemberFinished(id("tester"))

			registry.markMemberFinished(id("backend"))
			registry.markMemberStopped(id("frontend"))

			const logged = registry.snapshotForParent("parent")!.messages as TeamMessageRecord[]
			const byText = (text: string) => logged.find((m) => m.text === text)!
			expect(byText("direct").undeliveredTo).toEqual(["backend"])
			expect(byText("broadcast").undeliveredTo).toEqual(["backend", "frontend"])
			// tester had finished, so there was nobody to tell about "broadcast".
			expect(logged.filter((m) => m.to === "tester")).toEqual([])
		})

		it("marks mail still queued when the team dissolves", () => {
			const { id } = makeTeam()
			registry.sendMessage(id("frontend"), "backend", "never read")
			const record = registry.dissolveByParent("parent", "completed")!

			expect((record.messages[0] as TeamMessageRecord).undeliveredTo).toEqual(["backend"])
			expect((registry.getTeam(record.teamId)!.messages[0] as TeamMessageRecord).undeliveredTo).toEqual([
				"backend",
			])
		})

		it("hands out copies of the record that cannot rewrite it", () => {
			const { id } = makeTeam()
			registry.sendMessage(id("frontend"), "backend", "never read")
			registry.markMemberFinished(id("backend"))

			const first = registry.snapshotForParent("parent")!.messages[0] as TeamMessageRecord
			first.undeliveredTo!.push("tampered")

			expect((registry.snapshotForParent("parent")!.messages[0] as TeamMessageRecord).undeliveredTo).toEqual([
				"backend",
			])
		})
	})

	it("is idempotent, and a stop after a finish changes nothing", () => {
		const { id } = makeTeam()
		registry.markMemberFinished(id("backend"), "first")
		const changed = vi.fn()
		registry.on("changed", changed)
		const before = registry.snapshotForParent("parent")

		registry.markMemberFinished(id("backend"), "second")
		registry.markMemberStopped(id("backend"))

		expect(registry.snapshotForParent("parent")).toEqual(before)
		expect(changed).not.toHaveBeenCalled()
		expect(registry.unreadCount(id("frontend"))).toBe(1)
	})

	it("posts no notice when nobody is left running, but still reports the change", () => {
		const { id } = makeTeam(["backend", "frontend"])
		registry.markMemberFinished(id("backend"))
		const messagesBefore = registry.snapshotForParent("parent")!.messages.length
		const changed = vi.fn()
		const message = vi.fn()
		registry.on("changed", changed)
		registry.on("message", message)

		registry.markMemberFinished(id("frontend"))

		expect(registry.snapshotForParent("parent")!.messages).toHaveLength(messagesBefore)
		expect(message).not.toHaveBeenCalled()
		expect(changed).toHaveBeenCalledTimes(1)
	})

	it("is a no-op for a task on no team", () => {
		const changed = vi.fn()
		registry.on("changed", changed)
		registry.markMemberFinished("nobody", "x")
		registry.markMemberStopped("nobody")
		expect(changed).not.toHaveBeenCalled()
	})
})

describe("dissolve", () => {
	it("is idempotent", () => {
		const { snapshot } = makeTeam()
		const changed = vi.fn()
		registry.on("changed", changed)

		expect(registry.dissolveTeam(snapshot.teamId, "completed")?.status).toBe("completed")
		expect(registry.dissolveTeam(snapshot.teamId, "cancelled")).toBeUndefined()
		expect(registry.dissolveByParent("parent", "cancelled")).toBeUndefined()
		expect(registry.dissolveTeam("no-such-team", "cancelled")).toBeUndefined()
		expect(changed).toHaveBeenCalledTimes(1)
		expect(registry.getTeam(snapshot.teamId)?.status).toBe("completed")
	})

	it("removes every trace of membership", () => {
		const { id } = makeTeam()
		registry.sendMessage(id("backend"), "frontend", "unread")
		registry.dissolveByParent("parent", "cancelled")

		for (const name of ["backend", "frontend", "tester"]) {
			expect(registry.isTeamMember(id(name))).toBe(false)
			expect(registry.membershipOf(id(name))).toBeUndefined()
		}
		expect(registry.unreadCount(id("frontend"))).toBe(0)
		expect(registry.takeUnread(id("frontend"))).toEqual([])
		expect(registry.sendMessage(id("backend"), "frontend", "x").ok).toBe(false)
		expect(registry.addTask(id("backend"), "x").ok).toBe(false)
		expect(registry.listTasks(id("backend")).ok).toBe(false)
		expect(registry.activeTeams()).toEqual([])
	})

	it.each([
		["completed", "finished"],
		["cancelled", "stopped"],
	] as const)("records a %s team with its running members %s", (status, memberStatus) => {
		const { id, snapshot } = makeTeam()
		registry.markMemberStopped(id("tester"))
		registry.markMemberFinished(id("backend"), "done")
		const dissolved = registry.dissolveByParent("parent", status)!

		expect(dissolved).toMatchObject({ teamId: snapshot.teamId, status })
		expect(dissolved.members.map((m) => m.status)).toEqual(["finished", memberStatus, "stopped"])
		expect(registry.getTeam(snapshot.teamId)).toEqual(dissolved)
		expect(registry.snapshotForParent("parent")).toEqual(dissolved)
		expect(registry.snapshotForMember(id("frontend"))).toEqual(dissolved)
	})

	it("returns a record the caller cannot use to rewrite the kept one", () => {
		const { snapshot } = makeTeam()
		const dissolved = registry.dissolveTeam(snapshot.teamId, "completed")!

		dissolved.status = "cancelled"
		dissolved.members[0]!.name = "tampered"
		dissolved.members.pop()

		expect(registry.getTeam(snapshot.teamId)).toMatchObject({
			status: "completed",
			members: [{ name: "backend" }, { name: "frontend" }, { name: "tester" }],
		})
	})

	it("prefers the active team over the most recent dissolved one", () => {
		makeTeam(["a", "b"], { prefix: "1-" })
		registry.dissolveByParent("parent", "completed")
		const current = makeTeam(["c", "d"], { prefix: "2-" })

		expect(registry.snapshotForParent("parent")?.teamId).toBe(current.snapshot.teamId)
	})

	it("returns the newest record when a member was on several dissolved teams", () => {
		makeTeam(["a", "b"], { parent: "p1" })
		registry.dissolveByParent("p1", "completed")
		const later = makeTeam(["a", "b"], { parent: "p2" })
		registry.dissolveByParent("p2", "cancelled")

		expect(registry.snapshotForMember("a-id")?.teamId).toBe(later.snapshot.teamId)
	})

	it("keeps the 20 most recent dissolved teams", () => {
		const ids: string[] = []
		for (let i = 0; i < 21; i++) {
			const { snapshot } = makeTeam(["a", "b"], { parent: `p${i}`, prefix: `${i}-` })
			ids.push(snapshot.teamId)
			registry.dissolveTeam(snapshot.teamId, "completed")
		}

		expect(registry.getTeam(ids[0]!)).toBeUndefined()
		expect(registry.snapshotForParent("p0")).toBeUndefined()
		expect(registry.getTeam(ids[1]!)?.status).toBe("completed")
		expect(registry.getTeam(ids[20]!)?.status).toBe("completed")
	})

	it("dissolveOwnedBy touches only that owner's teams, cancelling by default", () => {
		const mine = {}
		const theirs = {}
		const a = makeTeam(["a", "b"], { parent: "pa", owner: mine, prefix: "a-" })
		const b = makeTeam(["a", "b"], { parent: "pb", owner: mine, prefix: "b-" })
		const c = makeTeam(["a", "b"], { parent: "pc", owner: theirs, prefix: "c-" })
		const d = makeTeam(["a", "b"], { parent: "pd", prefix: "d-" })

		registry.dissolveOwnedBy(mine)

		expect(registry.getTeam(a.snapshot.teamId)?.status).toBe("cancelled")
		expect(registry.getTeam(b.snapshot.teamId)?.status).toBe("cancelled")
		expect(registry.getTeam(c.snapshot.teamId)?.status).toBe("active")
		expect(registry.getTeam(d.snapshot.teamId)?.status).toBe("active")

		registry.dissolveOwnedBy(theirs, "completed")
		expect(registry.getTeam(c.snapshot.teamId)?.status).toBe("completed")
		expect(registry.getTeam(d.snapshot.teamId)?.status).toBe("active")
	})

	it("wakes every blocked member", async () => {
		vi.useFakeTimers()
		const { id } = makeTeam()
		const waits = ["backend", "frontend", "tester"].map((name) =>
			registry.waitForMessage(id(name), { timeoutMs: 180_000 }),
		)

		registry.dissolveByParent("parent", "completed")

		await expect(Promise.all(waits)).resolves.toEqual(["dissolved", "dissolved", "dissolved"])
		expect(waiterCount()).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
	})
})

describe("events", () => {
	it('emits "changed" with the team and parent ids for every accepted change', () => {
		const changed = vi.fn()
		registry.on("changed", changed)

		const { id, snapshot } = makeTeam()
		registry.sendMessage(id("backend"), "frontend", "hi")
		registry.addTask(id("backend"), "one")
		registry.claimTask(id("backend"), "T1")
		registry.updateTask(id("backend"), "T1", { status: "completed" })
		registry.markMemberFinished(id("backend"))
		registry.dissolveByParent("parent", "completed")

		expect(changed).toHaveBeenCalledTimes(7)
		for (const call of changed.mock.calls) {
			expect(call).toEqual([snapshot.teamId, "parent"])
		}
	})

	it("emits nothing for a refused operation", () => {
		const { id } = makeTeam()
		const changed = vi.fn()
		const message = vi.fn()
		registry.on("changed", changed)
		registry.on("message", message)

		registry.sendMessage(id("backend"), "nobody", "hi")
		registry.sendMessage(id("backend"), "frontend", "")
		registry.addTask(id("backend"), "")
		registry.claimTask(id("backend"), "T1")
		registry.updateTask(id("backend"), "T1", { status: "completed" })

		expect(changed).not.toHaveBeenCalled()
		expect(message).not.toHaveBeenCalled()
	})

	it('emits "message" once per posted message, system notices included', () => {
		const { id, snapshot } = makeTeam()
		const message = vi.fn()
		registry.on("message", message)

		registry.sendMessage(id("backend"), "all", "broadcast")
		registry.markMemberFinished(id("backend"))

		expect(message).toHaveBeenCalledTimes(2)
		expect(message.mock.calls[0]).toEqual([snapshot.teamId, expect.objectContaining({ id: "M1", to: "all" })])
		expect(message.mock.calls[1]![1]).toMatchObject({ id: "M2", from: TEAM_SYSTEM_SENDER })
	})

	it("hands listeners a copy of the message", () => {
		const { id } = makeTeam()
		registry.on("message", (_teamId, message) => {
			message.text = "tampered"
		})
		registry.sendMessage(id("backend"), "frontend", "original")

		expect(registry.takeUnread(id("frontend"))[0]!.text).toBe("original")
		expect(registry.snapshotForParent("parent")!.messages[0]!.text).toBe("original")
	})

	it("isolates a throwing listener: the call succeeds and later listeners still run", () => {
		const errors = vi.spyOn(console, "error").mockImplementation(() => {})
		const { id } = makeTeam()
		const after = vi.fn()
		registry.on("message", () => {
			throw new Error("webview disposed")
		})
		registry.on("changed", () => {
			throw new Error("webview disposed")
		})
		registry.on("message", after)

		const sent = registry.sendMessage(id("backend"), "frontend", "hi")

		expect(sent.ok).toBe(true)
		expect(after).toHaveBeenCalledTimes(1)
		expect(registry.unreadCount(id("frontend"))).toBe(1)
		expect(errors).toHaveBeenCalledTimes(2)
	})

	it("honours once() listeners", () => {
		const { id } = makeTeam()
		const once = vi.fn()
		registry.once("changed", once)

		registry.addTask(id("backend"), "one")
		registry.addTask(id("backend"), "two")

		expect(once).toHaveBeenCalledTimes(1)
		expect(registry.listenerCount("changed")).toBe(0)
	})
})

describe("snapshots are copies", () => {
	it("no returned value can change registry state", () => {
		const { id, snapshot } = makeTeam()
		registry.addTask(id("backend"), "one")
		registry.sendMessage(id("backend"), "frontend", "hello")
		const reference = registry.snapshotForParent("parent")

		// Mutate everything the API handed out.
		snapshot.members[0]!.name = "x"
		snapshot.members.push({ ...snapshot.members[0]! })
		const created = registry.getTeam(snapshot.teamId)!
		created.members[1]!.status = "stopped"
		created.tasks[0]!.title = "x"
		created.messages[0]!.text = "x"
		const active = registry.activeTeams()[0]
		active!.tasks.length = 0
		const membership = registry.membershipOf(id("backend"))!
		membership.self.status = "finished"
		membership.teammates[0]!.name = "x"
		const forMember = registry.snapshotForMember(id("tester"))!
		forMember.members.length = 0
		const listed = registry.listTasks(id("backend"))
		if (listed.ok) {
			listed.tasks[0]!.owner = "x"
		}
		const added = registry.addTask(id("backend"), "two")
		if (added.ok) {
			added.task.status = "completed"
			added.tasks[0]!.status = "completed"
		}
		const sent = registry.sendMessage(id("backend"), "tester", "for tester")
		if (sent.ok) {
			sent.message.text = "x"
			sent.recipients.push("x")
		}
		const taken = registry.takeUnread(id("tester"))
		taken[0]!.text = "x"

		const after = registry.snapshotForParent("parent")!
		expect(after.members).toEqual(reference!.members)
		expect(after.tasks.map((t) => [t.id, t.title, t.status, t.owner])).toEqual([
			["T1", "one", "pending", undefined],
			["T2", "two", "pending", undefined],
		])
		expect(after.messages.map((m) => m.text)).toEqual(["hello", "for tester"])
	})

	it("a dissolved team's record is copied on every read", () => {
		const { snapshot } = makeTeam()
		registry.dissolveTeam(snapshot.teamId, "completed")

		const read: TeamSnapshot = registry.getTeam(snapshot.teamId)!
		read.members[0]!.name = "tampered"
		read.status = "active"

		const again = registry.getTeam(snapshot.teamId)!
		expect(again.status).toBe("completed")
		expect(again.members[0]!.name).toBe("backend")
	})
})

describe("a finished member brought back by a message (G-37)", () => {
	/** A team owned by `owner`, with a waker registered for it that records every wake. */
	function wakingTeam(options: { refuse?: string; isolated?: string[] } = {}) {
		const owner = {}
		const woken: Array<Parameters<TeamWaker["wake"]>[0]> = []
		const refused: Array<{ names: string[]; from: string }> = []
		const waker: TeamWaker = {
			refuse: (members, from) => {
				refused.push({ names: members.map((m) => m.name), from })
				return options.refuse
			},
			wake: (member) => {
				woken.push(member)
			},
		}
		registry.setWaker(owner, waker)
		const names = ["backend", "frontend", "tester"]
		const id = (name: string) => `${name}-id`
		const snapshot = registry.createTeam({
			parentTaskId: "parent",
			owner,
			members: names.map((name) => ({
				taskId: id(name),
				name,
				mode: "code",
				message: `Build the ${name}.`,
				...(options.isolated?.includes(name) ? { isolated: true } : {}),
			})),
		})
		const status = (name: string) => registry.getTeam(snapshot.teamId)!.members.find((m) => m.name === name)!.status
		return { owner, waker, woken, refused, id, snapshot, status }
	}

	it("accepts a message to a finished member, runs it again, and queues the message for it", () => {
		const { id, woken, refused, snapshot, status } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")
		expect(status("frontend")).toBe("finished")

		const sent = registry.sendMessage(id("backend"), "frontend", "getUser now takes options.")

		expect(sent).toMatchObject({ ok: true, recipients: ["frontend"], woken: ["frontend"] })
		expect(status("frontend")).toBe("running")
		expect(refused).toEqual([{ names: ["frontend"], from: "member" }])
		expect(woken).toEqual([
			{
				teamId: snapshot.teamId,
				parentTaskId: "parent",
				taskId: id("frontend"),
				name: "frontend",
				by: "backend",
				messageId: sent.ok ? sent.message.id : "",
			},
		])
		// The message waits in its mailbox for the run that wakes it.
		expect(registry.takeUnread(id("frontend")).map((m) => m.text)).toEqual(["getUser now takes options."])
		expect(registry.isRunningMember(id("frontend"))).toBe(true)
	})

	it("tells the other running members it is working again, but not the writer", () => {
		const { id } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")
		registry.takeUnread(id("backend"))
		registry.takeUnread(id("tester"))

		registry.sendMessage(id("backend"), "frontend", "One more thing.")

		const notice = '"frontend" is working again: a message from "backend" brought it back.'
		expect(registry.takeUnread(id("tester")).map((m) => m.text)).toEqual([expect.stringContaining(notice)])
		expect(registry.takeUnread(id("backend"))).toEqual([])
		// The log keeps it, for the Team tab's feed.
		const log = registry.snapshotForParent("parent")!.messages
		expect(log.at(-1)).toMatchObject({ from: TEAM_SYSTEM_SENDER, to: TEAM_BROADCAST_RECIPIENT })
		expect(log.at(-1)!.text).toContain(notice)
	})

	it("leaves its task-list claims as they were", () => {
		const { id } = wakingTeam()
		const added = registry.addTask(id("frontend"), "Write client.md")
		expect(added.ok).toBe(true)
		expect(registry.claimTask(id("frontend"), "T1").ok).toBe(true)
		expect(registry.updateTask(id("frontend"), "T1", { status: "completed" }).ok).toBe(true)
		registry.markMemberFinished(id("frontend"), "Client done.")
		const before = registry.listTasks(id("backend"))
		expect(before).toMatchObject({ ok: true, tasks: [{ id: "T1", status: "completed", owner: "frontend" }] })

		registry.sendMessage(id("backend"), "frontend", "Rename the file.")

		expect(registry.listTasks(id("backend"))).toEqual(before)
	})

	it("keeps the newest result when it finishes again, and marks the run as a rerun until then", () => {
		const { id, snapshot } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "First result.")
		expect(registry.rerunOf(id("frontend"))).toBeUndefined()

		const sent = registry.sendMessage(id("backend"), "frontend", "Update it.")
		expect(registry.rerunOf(id("frontend"))).toEqual({ by: "backend", messageId: sent.ok ? sent.message.id : "" })

		registry.markMemberFinished(id("frontend"), "Second result.")

		const member = registry.getTeam(snapshot.teamId)!.members.find((m) => m.name === "frontend")!
		expect(member).toMatchObject({ status: "finished", resultSummary: "Second result." })
		expect(registry.rerunOf(id("frontend"))).toBeUndefined()
	})

	it('reaches finished members with "all" as well, and says which ran again', () => {
		const { id, woken } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")

		const sent = registry.sendMessage(id("backend"), "all", "The schema changed.")

		expect(sent).toMatchObject({ ok: true, recipients: ["frontend", "tester"], woken: ["frontend"] })
		expect(woken.map((m) => m.name)).toEqual(["frontend"])
	})

	it("refuses, with the limit's own words, when running it again would pass the live limit; it stays finished", () => {
		const limit = "Not sent: past nexgile-code.subagents.maxLive."
		const { id, woken, status, snapshot } = wakingTeam({ refuse: limit })
		registry.markMemberFinished(id("frontend"), "Client done.")
		const logged = registry.getTeam(snapshot.teamId)!.messages.length

		expect(registry.sendMessage(id("backend"), "frontend", "Again?")).toEqual({ ok: false, error: limit })
		expect(registry.sendMessage(id("backend"), "all", "Again, everyone?")).toEqual({ ok: false, error: limit })

		expect(status("frontend")).toBe("finished")
		expect(woken).toEqual([])
		expect(registry.getTeam(snapshot.teamId)!.messages.length).toBe(logged)
		expect(registry.unreadCount(id("tester"))).toBe(1) // only the "has finished" notice
	})

	it("still refuses a stopped member, saying it was stopped", () => {
		const { id, woken } = wakingTeam()
		registry.markMemberStopped(id("frontend"))

		expect(registry.sendMessage(id("backend"), "frontend", "Hello?")).toEqual({
			ok: false,
			error: '"frontend" has already been stopped; it can no longer receive messages.',
		})
		// "all" leaves it out.
		expect(registry.sendMessage(id("backend"), "all", "Hello, all")).toMatchObject({
			ok: true,
			recipients: ["tester"],
		})
		expect(woken).toEqual([])
	})


	it("refuses everything once the team has ended", () => {
		const { id, snapshot } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")
		registry.dissolveTeam(snapshot.teamId, "completed")

		expect(registry.sendMessage(id("backend"), "frontend", "Hello?")).toEqual({
			ok: false,
			error: "You are not a member of an active agent team.",
		})
		expect(registry.sendFromPerson("parent", "frontend", "Hello?")).toEqual({
			ok: false,
			error: "This team has ended; its members can no longer receive messages.",
		})
	})

	it("refuses as before when the team's owner registered no waker", () => {
		const { id } = makeTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")

		expect(registry.sendMessage(id("backend"), "frontend", "Hello?")).toEqual({
			ok: false,
			error: '"frontend" has already finished and reported to the orchestrator; it can no longer receive messages.',
		})
	})

	it("says in the finish notice that a message brings it back", () => {
		const { id } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")

		expect(registry.takeUnread(id("backend"))[0]!.text).toContain(
			'"frontend" has finished and reported to the orchestrator. A message to it brings it back to work',
		)
	})

	it("lets the person's message bring a finished member back", () => {
		const { id, woken, refused, status } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")
		registry.takeUnread(id("backend"))

		const sent = registry.sendFromPerson("parent", "frontend", "Add a summary line.")

		expect(sent).toMatchObject({ ok: true, woken: ["frontend"] })
		expect(status("frontend")).toBe("running")
		expect(refused).toEqual([{ names: ["frontend"], from: "person" }])
		expect(woken[0]).toMatchObject({ name: "frontend", by: "user" })
		expect(registry.takeUnread(id("backend"))[0]!.text).toContain(
			'"frontend" is working again: the user wrote to it.',
		)
	})

	it("sends the writer's message back as not acted on when the member could not run again", () => {
		const { id, status, snapshot } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")
		registry.takeUnread(id("backend"))
		registry.takeUnread(id("tester"))
		const sent = registry.sendMessage(id("backend"), "frontend", "Update it.")
		registry.takeUnread(id("tester"))

		registry.wakeFailed(id("frontend"))

		expect(status("frontend")).toBe("finished")
		expect(registry.rerunOf(id("frontend"))).toBeUndefined()
		const toBackend = registry.takeUnread(id("backend")).map((m) => m.text)
		expect(toBackend).toEqual([
			expect.stringContaining('"frontend" could not run again, so it stays finished'),
			`Your message ${sent.ok ? sent.message.id : ""} was NOT delivered to "frontend": it could not run again to read it, so nothing in it was acted on.`,
		])
		expect(registry.getTeam(snapshot.teamId)!.members.find((m) => m.name === "frontend")!.resultSummary).toBe(
			"Client done.",
		)
	})

	it("treats a waker that throws as a member that could not run again", () => {
		const owner = {}
		registry.setWaker(owner, {
			refuse: () => undefined,
			wake: () => {
				throw new Error("boom")
			},
		})
		const error = vi.spyOn(console, "error").mockImplementation(() => {})
		const { id, snapshot } = makeTeam(["backend", "frontend"], { owner })
		registry.markMemberFinished(id("frontend"), "Client done.")

		expect(registry.sendMessage(id("backend"), "frontend", "Update it.").ok).toBe(true)

		expect(registry.getTeam(snapshot.teamId)!.members.find((m) => m.name === "frontend")!.status).toBe("finished")
		expect(error).toHaveBeenCalled()
	})

	it("makes a wait_for_reply on a finished member wait for it to run and answer", async () => {
		const { id } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")
		registry.takeUnread(id("backend"))
		registry.sendMessage(id("backend"), "frontend", "Which signature did you use?")

		const waiting = track(registry.waitForMessage(id("backend"), { timeoutMs: 60_000, awaitFrom: ["frontend"] }))
		await Promise.resolve()
		expect(waiting.settled).toBe(false)

		registry.sendMessage(id("frontend"), "backend", "getUser(id, options).")
		await vi.waitFor(() => expect(waiting.value).toBe("message"))
	})

	it("stops bringing members back once its owner withdraws the waker", () => {
		const { id, owner } = wakingTeam()
		registry.markMemberFinished(id("frontend"), "Client done.")
		registry.setWaker(owner, undefined)

		expect(registry.sendMessage(id("backend"), "frontend", "Hello?").ok).toBe(false)
	})
})

