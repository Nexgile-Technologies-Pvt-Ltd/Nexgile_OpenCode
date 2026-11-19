import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import { getSessionModePromptSection } from "../../modes/session-prompt.ts"

/**
 * ART-32 (#265): the UI Designer's prompt carries the DESIGN SYSTEM section
 * for the chat's folder, so a page made there uses the project's colours.
 * Other modes get none.
 */

let folder: string

beforeEach(() => {
	folder = fs.mkdtempSync(path.join(os.tmpdir(), "ds-mode-"))
	fs.writeFileSync(path.join(folder, "tailwind.config.js"), "module.exports = { theme: { extend: { colors: { primary: '#0f766e' } } } }\n")
})

afterEach(() => {
	fs.rmSync(folder, { recursive: true, force: true })
})

describe("DESIGN SYSTEM in the UI Designer's prompt", () => {
	it("names the folder's Tailwind primary and the lookup order", () => {
		const section = getSessionModePromptSection("ui-designer", { workingDirectory: folder })
		expect(section).toContain("DESIGN SYSTEM")
		expect(section).toContain("In force: the tokens the project's code defines")
		expect(section).toContain("primary #0f766e")
		expect(section).toContain("tailwind.config.js")
	})

	it("is left out of other modes and of a chat without a folder", () => {
		expect(getSessionModePromptSection("code", { workingDirectory: folder })).not.toContain("DESIGN SYSTEM")
		expect(getSessionModePromptSection("ui-designer", {})).not.toContain("DESIGN SYSTEM")
	})
})
