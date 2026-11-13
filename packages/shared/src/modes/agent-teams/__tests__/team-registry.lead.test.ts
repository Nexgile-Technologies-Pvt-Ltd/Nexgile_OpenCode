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
// Ported from the Coding Agent (src/core/agent-teams/__tests__/TeamRegistry.lead.spec.ts)

import { TEAM_BROADCAST_RECIPIENT, TEAM_LEAD_MEMBER, TEAM_PERSON_SENDER } from "../types.ts"

import {
	TeamRegistry,
	TEAM_SYSTEM_SENDER,
	MAX_TEAM_MESSAGE_LENGTH,
	TEAM_STOP_ANSWER_MS,
	type UnansweredStopRequest,
	type WaitOutcome,
} from "../team-registry.ts"

/**
 * A team with a lead (G9): the agent that started its members in the
 * background is a member too, "lead", and keeps working beside them. And the
 * person, who writes to one member straight from the Agent Manager.
 *
 * Each test builds its own registry, so nothing leaks into the singleton the
 * tools and the provider share.
 */

let registry: TeamRegistry

beforeEach(() => {
	registry = new TeamRegistry()
})

afterEach(() => {
	vi.useRealTimers()
})

const LEAD = "lead-task"

/** A team led by LEAD, its other members named as given, with task ids "<name>-id". */
function leadTeam(names: string[] = ["backend", "frontend"], tasks?: { title: string }[]) {
	const id = (name: string) => `${name}-id`
	const snapshot = registry.createTeam({
		parentTaskId: LEAD,
		members: names.map((name) => ({ taskId: id(name), name, mode: "code", message: `Build the ${name}.` })),
		lead: { mode: "orchestrator" },
		...(tasks ? { tasks: tasks.map((task) => ({ title: task.title, note: null, blockedBy: null })) } : {}),
	})
	return { snapshot, id }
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

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("a team with a lead: forming it", () => {
	it("makes the lead its first member, named lead, running, and a member like the others", () => {
		const { snapshot, id } = leadTeam()

		expect(snapshot.members.map((m) => [m.name, m.taskId, m.status, m.lead ?? false])).toEqual([
			[TEAM_LEAD_MEMBER, LEAD, "running", true],
			["backend", id("backend"), "running", false],
			["frontend", id("frontend"), "running", false],
		])
		expect(snapshot.members[0]!.mode).toBe("orchestrator")
		expect(snapshot.parentTaskId).toBe(LEAD)
		expect(registry.isRunningMember(LEAD)).toBe(true)
		expect(registry.leadsActiveTeam(LEAD)).toBe(true)
		expect(registry.leadsActiveTeam(id("backend"))).toBe(false)
		expect(registry.membershipOf(LEAD)?.self.name).toBe(TEAM_LEAD_MEMBER)
		expect(registry.snapshotForParent(LEAD)?.teamId).toBe(snapshot.teamId)
		expect(registry.snapshotForMember(LEAD)?.teamId).toBe(snapshot.teamId)
	})

	it("never gives a member the lead's name or the person's", () => {
		const { snapshot } = leadTeam([TEAM_LEAD_MEMBER, TEAM_PERSON_SENDER])
		const names = snapshot.members.filter((m) => !m.lead).map((m) => m.name)

		expect(names).not.toContain(TEAM_LEAD_MEMBER)
		expect(names).not.toContain(TEAM_PERSON_SENDER)
		expect(new Set(snapshot.members.map((m) => m.name)).size).toBe(3)
	})

	it("records the items the lead planned as the lead's", () => {
		const { snapshot } = leadTeam(["backend", "frontend"], [{ title: "Orders API" }, { title: "Orders page" }])

		expect(snapshot.tasks.map((task) => [task.id, task.createdBy])).toEqual([
			["T1", TEAM_LEAD_MEMBER],
			["T2", TEAM_LEAD_MEMBER],
		])
	})

	it("refuses a lead that is already a member of another team", () => {
		registry.createTeam({
			parentTaskId: "orchestrator",
			members: [
				{ taskId: LEAD, name: "api", mode: "code", message: "Build the API." },
				{ taskId: "web-id", name: "web", mode: "code", message: "Build the page." },
			],
		})

		expect(() =>
			registry.createTeam({
				parentTaskId: LEAD,
				members: [
					{ taskId: "a-id", name: "a", mode: "code", message: "a" },
					{ taskId: "b-id", name: "b", mode: "code", message: "b" },
				],
				lead: { mode: "code" },
			}),
		).toThrow("a member of a team cannot lead another")
		expect(registry.snapshotForMember(LEAD)?.parentTaskId).toBe("orchestrator")
	})
})

describe("a team with a lead: working together", () => {
	it("carries messages between the lead and its members both ways", () => {
		const { id } = leadTeam()

		expect(registry.sendMessage(id("backend"), TEAM_LEAD_MEMBER, "Should totals include tax?").ok).toBe(true)
		expect(registry.takeUnread(LEAD).map((m) => [m.from, m.to, m.text])).toEqual([
			["backend", TEAM_LEAD_MEMBER, "Should totals include tax?"],
		])

		expect(registry.sendMessage(LEAD, "backend", "Yes, and round half up.").ok).toBe(true)
		expect(registry.takeUnread(id("backend")).map((m) => [m.from, m.text])).toEqual([
			[TEAM_LEAD_MEMBER, "Yes, and round half up."],
		])
	})

	it("sends the lead's message to everyone to every member but the lead", () => {
		const { id } = leadTeam()

		registry.sendMessage(LEAD, TEAM_BROADCAST_RECIPIENT, "The contract is in docs/orders.md.")

		expect(registry.unreadCount(id("backend"))).toBe(1)
		expect(registry.unreadCount(id("frontend"))).toBe(1)
		expect(registry.unreadCount(LEAD)).toBe(0)
	})

	it("lets the lead add, claim and complete items on the shared list", () => {
		leadTeam()

		const added = registry.addTask(LEAD, "Write the migration")
		expect(added.ok && added.task.createdBy).toBe(TEAM_LEAD_MEMBER)
		const id = added.ok ? added.task.id : ""

		const claimed = registry.claimTask(LEAD, id)
		expect(claimed.ok && claimed.task.owner).toBe(TEAM_LEAD_MEMBER)
		expect(registry.updateTask(LEAD, id, { status: "completed" }).ok).toBe(true)
	})

	it("tells the members, and not the lead, when a member finishes", () => {
		const { id } = leadTeam(["backend", "frontend", "tester"])

		registry.markMemberFinished(id("backend"), "API done.")

		const notice = registry.takeUnread(id("frontend"))
		expect(notice).toHaveLength(1)
		expect(notice[0]!.from).toBe(TEAM_SYSTEM_SENDER)
		expect(notice[0]!.text).toContain('"backend" has finished and reported to the lead')
		// The lead hears of it from the member's own result, so its completion's
		// wait is not cut short by a notice.
		expect(registry.unreadCount(LEAD)).toBe(0)
		expect(registry.leadsActiveTeam(LEAD)).toBe(true)
	})

	it("still tells the lead, privately, when a message of its was never read", () => {
		const { id } = leadTeam(["backend", "frontend", "tester"])

		registry.sendMessage(LEAD, "backend", "Use cents, not floats.")
		registry.markMemberStopped(id("backend"))

		const notices = registry.takeUnread(LEAD)
		expect(notices).toHaveLength(1)
		expect(notices[0]!.text).toMatch(/^Your message M\d+ was NOT delivered to "backend"/)
	})
})

describe("a team with a lead: how it ends", () => {
	it("ends, completed, when the last member finishes, keeping what the lead had not read", () => {
		const { snapshot, id } = leadTeam()

		registry.sendMessage(id("backend"), TEAM_LEAD_MEMBER, "Merged the API; the page can call it.")
		registry.markMemberFinished(id("backend"), "API done.")
		expect(registry.leadsActiveTeam(LEAD)).toBe(true)

		registry.markMemberFinished(id("frontend"), "Page done.")

		expect(registry.getTeam(snapshot.teamId)?.status).toBe("completed")
		expect(registry.leadsActiveTeam(LEAD)).toBe(false)
		expect(registry.isRunningMember(LEAD)).toBe(false)
		expect(registry.isTeamMember(id("frontend"))).toBe(false)

		const ended = registry.takeEndedLeadTeam(LEAD)
		expect(ended?.team.teamId).toBe(snapshot.teamId)
		expect(ended?.team.status).toBe("completed")
		expect(ended?.team.members.filter((m) => !m.lead).map((m) => m.resultSummary)).toEqual([
			"API done.",
			"Page done.",
		])
		expect(ended?.unread.map((m) => [m.from, m.text])).toEqual([
			["backend", "Merged the API; the page can call it."],
		])

		// Taken once.
		expect(registry.takeEndedLeadTeam(LEAD)).toBeUndefined()
	})

	it("ends the same way when the last member is stopped rather than finishing", () => {
		const { snapshot, id } = leadTeam()

		registry.markMemberFinished(id("backend"), "API done.")
		registry.markMemberStopped(id("frontend"))

		expect(registry.getTeam(snapshot.teamId)?.status).toBe("completed")
		// The lead's part in it is over too: the record lists it finished.
		expect(registry.takeEndedLeadTeam(LEAD)?.team.members.map((m) => m.status)).toEqual([
			"finished",
			"finished",
			"stopped",
		])
	})

	it("is cancelled when the lead itself is stopped, leaving nothing for it to read", () => {
		const { snapshot, id } = leadTeam()

		registry.markMemberStopped(LEAD)

		expect(registry.getTeam(snapshot.teamId)?.status).toBe("cancelled")
		expect(registry.isRunningMember(id("backend"))).toBe(false)
		expect(registry.takeEndedLeadTeam(LEAD)).toBeUndefined()
	})

	it("is not left behind when its lead delegates again, unlike a team whose starter waited", () => {
		const { snapshot } = leadTeam()

		expect(registry.dissolveLeftoverTeamOf(LEAD)).toBeUndefined()
		expect(registry.getTeam(snapshot.teamId)?.status).toBe("active")

		const waited = registry.createTeam({
			parentTaskId: "orchestrator",
			members: [
				{ taskId: "x-id", name: "x", mode: "code", message: "x" },
				{ taskId: "y-id", name: "y", mode: "code", message: "y" },
			],
		})
		expect(registry.dissolveLeftoverTeamOf("orchestrator")?.status).toBe("cancelled")
		expect(registry.getTeam(waited.teamId)?.status).toBe("cancelled")
		expect(registry.dissolveLeftoverTeamOf("nobody")).toBeUndefined()
	})

	it("keeps its ended record per lead, untouched by another lead's team", () => {
		const { id } = leadTeam()
		registry.createTeam({
			parentTaskId: "other-lead",
			members: [
				{ taskId: "p-id", name: "p", mode: "code", message: "p" },
				{ taskId: "q-id", name: "q", mode: "code", message: "q" },
			],
			lead: { mode: "code" },
		})

		registry.markMemberFinished(id("backend"))
		registry.markMemberFinished(id("frontend"))

		expect(registry.takeEndedLeadTeam("other-lead")).toBeUndefined()
		expect(registry.leadsActiveTeam("other-lead")).toBe(true)
		expect(registry.takeEndedLeadTeam(LEAD)).toBeDefined()
	})
})

describe("the person writes to one member", () => {
	it("reaches only that member, as the person, and is in the team's log", () => {
		const { id } = leadTeam()

		const sent = registry.sendFromPerson(LEAD, "backend", "  Use the staging database.  ")

		expect(sent.ok).toBe(true)
		const mail = registry.takeUnread(id("backend"))
		expect(mail.map((m) => [m.from, m.to, m.text])).toEqual([
			[TEAM_PERSON_SENDER, "backend", "Use the staging database."],
		])
		expect(registry.unreadCount(id("frontend"))).toBe(0)
		expect(registry.unreadCount(LEAD)).toBe(0)
		expect(registry.snapshotForParent(LEAD)?.messages.at(-1)?.from).toBe(TEAM_PERSON_SENDER)
	})

	it("finds the member however the name is typed", () => {
		const { id } = leadTeam()

		expect(registry.sendFromPerson(LEAD, " @Backend ", "Hi.").ok).toBe(true)
		expect(registry.unreadCount(id("backend"))).toBe(1)
	})

	it("works for a team whose starter waits for it, too", () => {
		registry.createTeam({
			parentTaskId: "orchestrator",
			members: [
				{ taskId: "api-id", name: "api", mode: "code", message: "Build the API." },
				{ taskId: "web-id", name: "web", mode: "code", message: "Build the page." },
			],
		})

		expect(registry.sendFromPerson("orchestrator", "web", "Dark mode first.").ok).toBe(true)
		expect(registry.takeUnread("web-id")[0]!.from).toBe(TEAM_PERSON_SENDER)
	})

	it.each([
		["the lead", TEAM_LEAD_MEMBER, "Hi.", "The lead is the chat that started this team: write to it there."],
		["nobody by that name", "designer", "Hi.", 'No member of this team is named "designer".'],
		["no name", "", "Hi.", 'No member of this team is named "".'],
		["an empty message", "backend", "   ", "The message is empty."],
	])("refuses %s", (_case, to, text, error) => {
		leadTeam()

		expect(registry.sendFromPerson(LEAD, to, text)).toEqual({ ok: false, error })
	})

	it("refuses a message over the limit, saying how long it is", () => {
		leadTeam()

		const result = registry.sendFromPerson(LEAD, "backend", "x".repeat(MAX_TEAM_MESSAGE_LENGTH + 1))

		expect(result).toEqual({
			ok: false,
			error: `The message is ${MAX_TEAM_MESSAGE_LENGTH + 1} characters; the limit is ${MAX_TEAM_MESSAGE_LENGTH}.`,
		})
	})

	it("refuses a member that has finished or been stopped", () => {
		const { id } = leadTeam(["backend", "frontend", "tester"])
		registry.markMemberFinished(id("backend"))
		registry.markMemberStopped(id("frontend"))

		expect(registry.sendFromPerson(LEAD, "backend", "Hi.")).toEqual({
			ok: false,
			error: '"backend" has already finished; it can no longer receive messages.',
		})
		expect(registry.sendFromPerson(LEAD, "frontend", "Hi.")).toEqual({
			ok: false,
			error: '"frontend" has already been stopped; it can no longer receive messages.',
		})
	})

	it("refuses once the team has ended, and for a chat that started none", () => {
		const { id } = leadTeam()
		registry.markMemberFinished(id("backend"))
		registry.markMemberFinished(id("frontend"))

		const ended = { ok: false, error: "This team has ended; its members can no longer receive messages." }
		expect<unknown>(registry.sendFromPerson(LEAD, "backend", "Hi.")).toEqual(ended)
		expect<unknown>(registry.sendFromPerson("no-team", "backend", "Hi.")).toEqual(ended)
	})

	it("ends the lead's wait for a member that finishes or is stopped without answering, while the team works on", async () => {
		const { id } = leadTeam(["backend", "frontend", "docs"])

		const onBackend = track(registry.waitForMessage(LEAD, { timeoutMs: 180_000, awaitFrom: ["backend"] }))
		const onFrontend = track(registry.waitForMessage(LEAD, { timeoutMs: 180_000, awaitFrom: ["frontend"] }))
		registry.markMemberFinished(id("backend"), "Shipped the API.")
		await flush()

		// No notice is queued for the lead (its result tells it), yet the wait on
		// backend ends at once instead of running to its bound; the one on a
		// member still working goes on.
		expect(onBackend.value).toBe("no_teammates")
		expect(onFrontend.settled).toBe(false)
		expect(registry.unreadCount(LEAD)).toBe(0)
		expect(registry.snapshotForParent(LEAD)?.status).toBe("active")

		registry.markMemberStopped(id("frontend"))
		await flush()
		expect(onFrontend.value).toBe("no_teammates")
	})

	it("ends a member's wait for one teammate's reply: the person may be the answer", async () => {
		const { id } = leadTeam()

		const waiting = track(registry.waitForMessage(id("backend"), { timeoutMs: 5000, awaitFrom: ["frontend"] }))
		registry.sendMessage(LEAD, "backend", "Status?")
		await flush()
		// A message from someone else it is not waiting for leaves it waiting.
		expect(waiting.settled).toBe(false)

		registry.sendFromPerson(LEAD, "backend", "Skip the frontend, ship the API.")
		await flush()
		expect(waiting.value).toBe("message")
	})
})

describe("the lead asks a member to stop (G-36)", () => {
	it("reaches only that member, marked as a stop request, with the reason as its text", () => {
		const { id } = leadTeam()

		const sent = registry.requestStop(LEAD, "backend", "  The count is no longer needed.  ")

		expect(sent.ok).toBe(true)
		const mail = registry.takeUnread(id("backend"))
		expect(mail.map((m) => [m.from, m.to, m.text, m.stopRequest])).toEqual([
			[TEAM_LEAD_MEMBER, "backend", "The count is no longer needed.", true],
		])
		expect(registry.unreadCount(id("frontend"))).toBe(0)
		expect(registry.stopRequestFor(id("backend"))).toMatchObject({
			messageId: mail[0]!.id,
			reason: "The count is no longer needed.",
		})
		// In the team's log, still waiting.
		const logged = registry.snapshotForParent(LEAD)?.messages.at(-1)
		expect(logged).toMatchObject({ id: mail[0]!.id, stopRequest: true })
		expect(logged?.stopOutcome).toBeUndefined()
	})

	it.each([
		["a member that is not the lead", "backend", "frontend", /Only the team's lead can ask a member to stop/],
		[
			"everyone at once",
			LEAD,
			TEAM_BROADCAST_RECIPIENT,
			/A stop request goes to one member: name it in to\. "all" is refused/,
		],
		["everyone, spelled another way", LEAD, "everyone", /"all" is refused/],
		["nobody by that name", LEAD, "designer", /No member is named "designer"\. Members: "backend", "frontend"\./],
		["itself", LEAD, TEAM_LEAD_MEMBER, /You cannot ask yourself to stop/],
	])("refuses %s, sending nothing", (_case, from, to, error) => {
		const { id } = leadTeam()
		const sender = from === LEAD ? LEAD : id(from)

		const result = registry.requestStop(sender, to, "Stop.")

		expect(result.ok).toBe(false)
		expect(result.ok ? "" : result.error).toMatch(error)
		expect(registry.snapshotForParent(LEAD)?.messages).toEqual([])
		expect(registry.unreadCount(id("backend")) + registry.unreadCount(id("frontend"))).toBe(0)
	})

	it("refuses a request with no reason", () => {
		leadTeam()

		expect(registry.requestStop(LEAD, "backend", "   ")).toEqual({
			ok: false,
			error: "A stop request needs a reason: put it in message.",
		})
	})

	it("refuses a member that has finished or been stopped: there is nothing to stop", () => {
		const { id } = leadTeam(["backend", "frontend", "tester"])
		registry.markMemberFinished(id("backend"))
		registry.markMemberStopped(id("frontend"))

		expect(registry.requestStop(LEAD, "backend", "Stop.")).toEqual({
			ok: false,
			error: '"backend" has already finished; there is nothing to stop.',
		})
		expect(registry.requestStop(LEAD, "frontend", "Stop.")).toEqual({
			ok: false,
			error: '"frontend" has already been stopped; there is nothing to stop.',
		})
	})

	it("refuses a second request while the first has not been answered", () => {
		leadTeam()
		const first = registry.requestStop(LEAD, "backend", "Stop.")

		const second = registry.requestStop(LEAD, "backend", "Stop now.")

		expect(second.ok).toBe(false)
		expect(second.ok ? "" : second.error).toContain(
			`You already asked "backend" to stop (${first.ok ? first.message.id : ""})`,
		)
	})

	it("cannot be sent in a team whose starter waits for it: nobody leads it", () => {
		registry.createTeam({
			parentTaskId: "orchestrator",
			members: [
				{ taskId: "api-id", name: "api", mode: "code", message: "Build the API." },
				{ taskId: "web-id", name: "web", mode: "code", message: "Build the page." },
			],
		})

		const result = registry.requestStop("api-id", "web", "Stop.")

		expect(result).toEqual({
			ok: false,
			error: "Only a team's lead can ask a member to stop, and this team has none. If you think a teammate should stop, say so in your attempt_completion result.",
		})
	})

	it("ends as finished when the member finishes, and nothing stops it later", () => {
		vi.useFakeTimers()
		const { id } = leadTeam()
		const onUnanswered = vi.fn()
		registry.requestStop(LEAD, "backend", "Not needed.", { onUnanswered })

		registry.markMemberFinished(id("backend"), "Counted to 40; 41 to 200 are left.")

		expect(registry.stopRequestFor(id("backend"))).toBeUndefined()
		const request = registry.snapshotForParent(LEAD)?.messages.find((m) => m.stopRequest)
		expect(request?.stopOutcome).toBe("finished")
		vi.advanceTimersByTime(TEAM_STOP_ANSWER_MS * 2)
		expect(onUnanswered).not.toHaveBeenCalled()
	})

	it("ends as replied when the member writes to the lead, which may ask again", () => {
		vi.useFakeTimers()
		const { id } = leadTeam()
		const onUnanswered = vi.fn()
		registry.requestStop(LEAD, "backend", "Not needed.", { onUnanswered })

		// Mail to another member is not an answer to the lead.
		registry.sendMessage(id("backend"), "frontend", "The API moved to /v2.")
		expect(registry.stopRequestFor(id("backend"))).toBeDefined()

		const reply = registry.sendMessage(id("backend"), TEAM_LEAD_MEMBER, "I must reach 200 first.")

		expect(reply.ok).toBe(true)
		expect(registry.stopRequestFor(id("backend"))).toBeUndefined()
		expect(registry.isRunningMember(id("backend"))).toBe(true)
		expect(registry.snapshotForParent(LEAD)?.messages.find((m) => m.stopRequest)?.stopOutcome).toBe("replied")
		// The lead reads the reply as a team message and decides.
		expect(registry.takeUnread(LEAD).map((m) => [m.from, m.text])).toEqual([["backend", "I must reach 200 first."]])
		vi.advanceTimersByTime(TEAM_STOP_ANSWER_MS * 2)
		expect(onUnanswered).not.toHaveBeenCalled()

		// Asked again: a new request, with its own wait.
		expect(registry.requestStop(LEAD, "backend", "Please stop now.").ok).toBe(true)
		expect(registry.stopRequestFor(id("backend"))?.reason).toBe("Please stop now.")
	})

	it("counts a message to everyone as a reply: the lead is among those who read it", () => {
		const { id } = leadTeam()
		registry.requestStop(LEAD, "backend", "Not needed.")

		registry.sendMessage(id("backend"), TEAM_BROADCAST_RECIPIENT, "Cannot stop: the migration is half done.")

		expect(registry.stopRequestFor(id("backend"))).toBeUndefined()
	})

	it("asks for a stop after 3 minutes with neither a finish nor a reply, once, recorded as unanswered", () => {
		vi.useFakeTimers()
		const { snapshot, id } = leadTeam()
		const onUnanswered = vi.fn<(request: UnansweredStopRequest) => void>()
		const sent = registry.requestStop(LEAD, "backend", "Not needed.", { onUnanswered })

		vi.advanceTimersByTime(TEAM_STOP_ANSWER_MS - 1)
		expect(onUnanswered).not.toHaveBeenCalled()

		vi.advanceTimersByTime(1)
		expect(onUnanswered).toHaveBeenCalledTimes(1)
		expect(onUnanswered.mock.calls[0]![0]).toMatchObject({
			teamId: snapshot.teamId,
			parentTaskId: LEAD,
			taskId: id("backend"),
			name: "backend",
			reason: "Not needed.",
			messageId: sent.ok ? sent.message.id : "",
		})
		expect(registry.snapshotForParent(LEAD)?.messages.find((m) => m.stopRequest)?.stopOutcome).toBe("unanswered")

		// The stop that follows keeps the record as it was.
		registry.markMemberStopped(id("backend"))
		expect(registry.snapshotForParent(LEAD)?.messages.find((m) => m.stopRequest)?.stopOutcome).toBe("unanswered")
		vi.advanceTimersByTime(TEAM_STOP_ANSWER_MS * 2)
		expect(onUnanswered).toHaveBeenCalledTimes(1)
	})

	it("ends as stopped when the member is stopped another way, or its team ends, before it answers", () => {
		vi.useFakeTimers()
		const { id } = leadTeam(["backend", "frontend", "tester"])
		const onUnanswered = vi.fn()
		registry.requestStop(LEAD, "backend", "Not needed.", { onUnanswered })
		registry.requestStop(LEAD, "frontend", "Not needed either.", { onUnanswered })

		// The person stops backend from the Agent Manager.
		registry.markMemberStopped(id("backend"))
		// The lead ends, and its team with it.
		registry.markMemberStopped(LEAD)

		const requests = registry.snapshotForParent(LEAD)?.messages.filter((m) => m.stopRequest) ?? []
		expect(requests.map((m) => [m.to, m.stopOutcome])).toEqual([
			["backend", "stopped"],
			["frontend", "stopped"],
		])
		vi.advanceTimersByTime(TEAM_STOP_ANSWER_MS * 2)
		expect(onUnanswered).not.toHaveBeenCalled()
	})

})

describe("a finished member of a team the chat leads is brought back (G-37)", () => {
	/** A led team whose owner can bring members back, recording each wake. */
	function wakingLeadTeam(names: string[] = ["api", "client"]) {
		const owner = {}
		const woken: string[] = []
		registry.setWaker(owner, {
			refuse: () => undefined,
			wake: (member) => {
				woken.push(`${member.name}<-${member.by}`)
			},
		})
		const id = (name: string) => `${name}-id`
		const snapshot = registry.createTeam({
			parentTaskId: LEAD,
			owner,
			members: names.map((name) => ({ taskId: id(name), name, mode: "code", message: `Write ${name}.md.` })),
			lead: { mode: "orchestrator" },
		})
		const member = (name: string) => registry.getTeam(snapshot.teamId)!.members.find((m) => m.name === name)!
		return { id, woken, snapshot, member }
	}

	it("runs a finished member again when a teammate writes to it, without a notice to the lead", () => {
		const { id, woken, member } = wakingLeadTeam()
		registry.markMemberFinished(id("api"), "api.md: getUser(id).")
		registry.takeUnread(id("client"))

		const sent = registry.sendMessage(id("client"), "api", "Make it getUser(id, options).")

		expect(sent).toMatchObject({ ok: true, woken: ["api"] })
		expect(member("api").status).toBe("running")
		expect(woken).toEqual(["api<-client"])
		// The lead hears from api's next result, not from a notice that would cut its wait short.
		expect(registry.takeUnread(LEAD)).toEqual([])
		expect(registry.snapshotForParent(LEAD)!.messages.at(-1)!.text).toContain('"api" is working again')
	})

	it("ends the lead's wait on a member it brought back once that member finishes again", async () => {
		const { id, woken } = wakingLeadTeam(["api", "client", "docs"])
		registry.markMemberFinished(id("api"), "api.md: getUser(id).")

		expect(registry.sendMessage(LEAD, "api", "Make it getUser(id, options).")).toMatchObject({ ok: true })
		expect(woken).toEqual(["api<-lead"])
		const waiting = track(registry.waitForMessage(LEAD, { timeoutMs: 180_000, awaitFrom: ["api"] }))
		await flush()
		expect(waiting.settled).toBe(false)
		// Its run reads the message (an unread one would be reported to the lead
		// as never delivered, and that notice ends the wait as mail).
		expect(registry.takeUnread(id("api")).map((m) => m.text)).toEqual(["Make it getUser(id, options)."])

		// It finishes again without writing back: its result is the answer, so
		// the wait ends now rather than at its 3-minute bound.
		registry.markMemberFinished(id("api"), "api.md: getUser(id, options).")
		await flush()
		expect(waiting.value).toBe("no_teammates")
		expect(registry.leadsActiveTeam(LEAD)).toBe(true)
	})

	it("keeps the team working while the member runs again, and ends it when the last one finishes again", () => {
		const { id } = wakingLeadTeam()
		registry.markMemberFinished(id("api"), "api.md: getUser(id).")
		registry.sendMessage(id("client"), "api", "Make it getUser(id, options).")
		registry.markMemberFinished(id("client"), "client.md written.")

		// api still runs: the team has not ended.
		expect(registry.leadsActiveTeam(LEAD)).toBe(true)
		expect(registry.takeEndedLeadTeam(LEAD)).toBeUndefined()

		registry.markMemberFinished(id("api"), "api.md: getUser(id, options).")

		const ended = registry.takeEndedLeadTeam(LEAD)
		expect(ended?.team.status).toBe("completed")
		expect(ended?.team.members.find((m) => m.name === "api")?.resultSummary).toBe("api.md: getUser(id, options).")
	})

	it("lets the lead and the person write to a finished member too", () => {
		const { id, woken } = wakingLeadTeam(["api", "client", "docs"])
		registry.markMemberFinished(id("api"), "Done.")
		registry.markMemberFinished(id("docs"), "Done.")

		expect(registry.sendMessage(LEAD, "api", "Add a summary line.")).toMatchObject({ ok: true, woken: ["api"] })
		expect(registry.sendFromPerson(LEAD, "docs", "Add a summary line.")).toMatchObject({
			ok: true,
			woken: ["docs"],
		})
		expect(woken).toEqual(["api<-lead", `docs<-${TEAM_PERSON_SENDER}`])
	})

	it("refuses a stopped member, and every member once the team has ended", () => {
		const { id } = wakingLeadTeam()
		registry.markMemberStopped(id("api"))

		expect(registry.sendMessage(id("client"), "api", "Hello?")).toEqual({
			ok: false,
			error: '"api" has already been stopped; it can no longer receive messages.',
		})
		expect(registry.sendFromPerson(LEAD, "api", "Hello?")).toEqual({
			ok: false,
			error: '"api" has already been stopped; it can no longer receive messages.',
		})

		registry.markMemberFinished(id("client"), "Done.")
		expect(registry.sendMessage(LEAD, "client", "One more?")).toEqual({
			ok: false,
			error: "You are not a member of an active agent team.",
		})
		expect(registry.sendFromPerson(LEAD, "client", "One more?")).toEqual({
			ok: false,
			error: "This team has ended; its members can no longer receive messages.",
		})
	})

	it("still refuses a stop request to a finished member", () => {
		const { id } = wakingLeadTeam()
		registry.markMemberFinished(id("api"), "Done.")

		expect(registry.requestStop(LEAD, "api", "No longer needed.")).toEqual({
			ok: false,
			error: '"api" has already finished; there is nothing to stop.',
		})
	})
})

