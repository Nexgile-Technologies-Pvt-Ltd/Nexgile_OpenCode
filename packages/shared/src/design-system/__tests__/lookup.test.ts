import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import * as fs from "fs/promises"
import * as os from "os"
import * as path from "path"

import type { DesignSystem } from "../types"

import { writeDesignSystemFolder } from "../format"
import { machineDesignSystemDir, projectDesignSystemDir, userDesignSystemDir } from "../locations"
import { lookUpDesignSystem } from "../lookup"
import { resolveConfigDir } from "../../config/paths.ts"

/**
 * The lookup in the report's precedence (AR-10, #1101): the project's
 * `.nexgile/design-system/` beats the tokens its code defines, which beat the
 * person's default, which beats the machine default. The person's words come
 * before all four, as guidance to the model (the section's spec). One case
 * per level.
 */

let base: string
let project: string
let home: string
let machine: string

const system = (primary: string): DesignSystem => ({
	manifest: { name: primary },
	tokens: { themes: { light: { primary } } },
})

const lookup = () => lookUpDesignSystem({ cwd: project, configDir: home, machineDir: machine })

beforeEach(async () => {
	base = await fs.mkdtemp(path.join(os.tmpdir(), "ds-lookup-"))
	project = path.join(base, "project")
	home = path.join(base, "home", ".nexgile")
	machine = path.join(base, "machine", "design-system")
	await fs.mkdir(project, { recursive: true })
	await fs.mkdir(home, { recursive: true })
	// Every level has a design system; each case removes the ones above the level it checks.
	await writeDesignSystemFolder(projectDesignSystemDir(project), system("#111111"))
	await fs.writeFile(
		path.join(project, "tailwind.config.js"),
		"module.exports = { theme: { colors: { primary: '#222222' } } }\n",
	)
	await writeDesignSystemFolder(userDesignSystemDir(home), system("#333333"))
	await writeDesignSystemFolder(machine, system("#444444"))
})

afterEach(async () => {
	await fs.rm(base, { recursive: true, force: true })
})

describe("lookUpDesignSystem", () => {
	it("level 2: the project's .nexgile/design-system/ beats the code's tokens and both defaults", async () => {
		const found = await lookup()

		expect(found.found?.level).toBe("project")
		expect(found.found?.dir).toBe(path.join(project, ".nexgile", "design-system"))
		expect(found.found?.system.tokens.themes?.light).toEqual({ primary: "#111111" })
		expect(found.problems).toEqual([])
	})

	it("level 3: without the folder, the tokens the code defines beat both defaults", async () => {
		await fs.rm(path.join(project, ".nexgile"), { recursive: true })

		const found = await lookup()

		expect(found.found?.level).toBe("code")
		expect(found.found?.dir).toBe(project)
		expect(found.found?.system.tokens.themes?.light).toEqual({ primary: "#222222" })
		expect(found.found?.system.manifest.builtFrom).toEqual(["tailwind.config.js"])
	})

	// The code's tokens are the app's own look, for a page that shows the app: any other page goes on to the next
	// level, so the person's default (else the machine's) is read too, as the fallback.
	it("level 3 also reads the person's default, for a page that does not show the app", async () => {
		await fs.rm(path.join(project, ".nexgile"), { recursive: true })

		const found = await lookup()

		expect(found.found?.level).toBe("code")
		expect(found.fallback?.level).toBe("user")
		expect(found.fallback?.dir).toBe(path.join(home, "design-system"))
		expect(found.fallback?.system.tokens.themes?.light).toEqual({ primary: "#333333" })
	})

	it("level 3 falls back to the machine default when the person has none, and to nothing when neither is set", async () => {
		await fs.rm(path.join(project, ".nexgile"), { recursive: true })
		await fs.rm(path.join(home, "design-system"), { recursive: true })

		const machineOnly = await lookup()
		expect(machineOnly.found?.level).toBe("code")
		expect(machineOnly.fallback).toMatchObject({ level: "machine", dir: machine })

		await fs.rm(machine, { recursive: true })
		const none = await lookup()
		expect(none.found?.level).toBe("code")
		expect("fallback" in none).toBe(false)
	})

	it("reads no fallback when the project's own design system is in force, or a default is", async () => {
		expect("fallback" in (await lookup())).toBe(false)

		await fs.rm(path.join(project, ".nexgile"), { recursive: true })
		await fs.rm(path.join(project, "tailwind.config.js"))
		const user = await lookup()
		expect(user.found?.level).toBe("user")
		expect("fallback" in user).toBe(false)
	})

	it("level 4: with no folder and no tokens in the code, the person's default beats the machine's", async () => {
		await fs.rm(path.join(project, ".nexgile"), { recursive: true })
		await fs.rm(path.join(project, "tailwind.config.js"))

		const found = await lookup()

		expect(found.found?.level).toBe("user")
		expect(found.found?.dir).toBe(path.join(home, "design-system"))
		expect(found.found?.system.tokens.themes?.light).toEqual({ primary: "#333333" })
	})

	it("level 5: the machine default an administrator set, when nothing above has one", async () => {
		await fs.rm(path.join(project, ".nexgile"), { recursive: true })
		await fs.rm(path.join(project, "tailwind.config.js"))
		await fs.rm(path.join(home, "design-system"), { recursive: true })

		const found = await lookup()

		expect(found.found?.level).toBe("machine")
		expect(found.found?.dir).toBe(machine)
		expect(found.found?.system.tokens.themes?.light).toEqual({ primary: "#444444" })
	})

	it("finds none when no level has one", async () => {
		await fs.rm(path.join(project, ".nexgile"), { recursive: true })
		await fs.rm(path.join(project, "tailwind.config.js"))
		await fs.rm(path.join(home, "design-system"), { recursive: true })
		await fs.rm(machine, { recursive: true })

		expect(await lookup()).toEqual({ problems: [] })
	})

	it("names a folder it cannot use and goes on to the next level", async () => {
		await fs.writeFile(path.join(projectDesignSystemDir(project), "tokens.json"), "{ not json", "utf8")

		const found = await lookup()

		expect(found.found?.level).toBe("code")
		expect(found.problems).toHaveLength(1)
		expect(found.problems[0]).toContain(path.join(project, ".nexgile", "design-system", "tokens.json"))
		expect(found.problems[0]).toContain("is not valid JSON")
	})

	it("never reads a project file the person's .nexgileignore keeps out", async () => {
		await fs.rm(path.join(project, ".nexgile"), { recursive: true })

		const found = await lookUpDesignSystem({
			cwd: project,
			configDir: home,
			machineDir: machine,
			allows: (file) => path.basename(file) !== "tailwind.config.js",
		})

		expect(found.found?.level).toBe("user")
	})
})

describe("where design systems live", () => {
	it("the project's in .nexgile/design-system/, the person's in ~/.nexgile/design-system/", () => {
		expect(projectDesignSystemDir("/work/app")).toBe(path.join("/work/app", ".nexgile", "design-system"))
		expect(userDesignSystemDir("/home/ana/.nexgile")).toBe(path.join("/home/ana", ".nexgile", "design-system"))
	})

	it("the machine's in the machine Nexgile folder beside the managed catalog, on each platform", () => {
		expect(machineDesignSystemDir("linux", {})).toBe("/etc/nexgile/design-system")
		expect(machineDesignSystemDir("darwin", {})).toBe("/Library/Application Support/Nexgile/design-system")
		expect(machineDesignSystemDir("win32", { PROGRAMDATA: "D:\\ProgramData" })).toBe(
			"D:\\ProgramData\\Nexgile\\design-system",
		)
		expect(machineDesignSystemDir("win32", {})).toBe("C:\\ProgramData\\Nexgile\\design-system")
	})

	it("the person's default on Windows: %USERPROFILE%\\.nexgile-opencode\\design-system", () => {
		expect(userDesignSystemDir(resolveConfigDir({}, "C:\\Users\\ana").replace(/\//g, "\\"), "win32")).toBe(
			"C:\\Users\\ana\\.nexgile-opencode\\design-system",
		)
		expect(userDesignSystemDir("C:\\Users\\ana\\.nexgile", "win32")).toBe("C:\\Users\\ana\\.nexgile\\design-system")
		expect(userDesignSystemDir("/home/ana/.nexgile", "linux")).toBe("/home/ana/.nexgile/design-system")
	})

	it.if(process.platform === "win32")("builds the project's with Windows separators", () => {
		expect(projectDesignSystemDir("C:\\work\\app")).toBe("C:\\work\\app\\.nexgile\\design-system")
	})
})
