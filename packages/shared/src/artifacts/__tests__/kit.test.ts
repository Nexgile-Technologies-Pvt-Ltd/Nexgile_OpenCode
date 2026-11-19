/**
 * ART-09 (#242): the kit's name parsing, the inliner exports use, and the store the kit: protocol serves
 * from (manifest-only, sha256-checked). Inliner cases ported from the Coding Agent's artifactKit.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  createArtifactKitStore,
  inlineArtifactKit,
  kitFileOf,
  kitFilePath,
  kitReaderOf,
  kitStylesheetText,
  locateArtifactKit,
  scriptDataIsSafe,
  sha256Hex,
  type KitReader,
} from '../kit.ts'
import { isSafeKitPath, validateArtifactKitManifest } from '../kit-catalog.ts'
import { builtKitReader } from './kit-source.ts'

/** A kit of a few files in memory; `asked` records what the page made it read. */
function fakeKit(files: Record<string, string | Buffer>) {
  const asked: string[] = []
  const byName = new Map(Object.entries(files).map(([file, bytes]) => [file.toLowerCase(), { file, bytes }]))
  const read: KitReader = async file => {
    asked.push(file)
    const found = byName.get(file.toLowerCase())
    return found ? { file: found.file, bytes: Buffer.from(found.bytes) } : undefined
  }
  return { read, asked }
}

const FONT = Buffer.from([0x77, 0x4f, 0x46, 0x32, 1, 2, 3])
const FONT_URI = `data:font/woff2;base64,${FONT.toString('base64')}`

const KIT = {
  'chart.js': '!function(){window.Chart=function(){}}();\n//# sourceMappingURL=chart.umd.min.js.map\n',
  'kit.css': ':root { --kit-accent: #2b59c3; }\n',
  'fonts/fraunces.css': '@font-face { font-family: "Fraunces"; src: url(fraunces-latin-wght-normal.woff2) format("woff2"); }\n',
  'fonts/fraunces-latin-wght-normal.woff2': FONT,
}

describe("kitFileOf", () => {
	it("reads the kit path a reference names, however it is spelled", () => {
		expect(kitFileOf("kit:chart.js")).toBe("chart.js")
		expect(kitFileOf("  KIT:fonts/fraunces.css ")).toBe("fonts/fraunces.css")
		expect(kitFileOf("kit:/chart.js")).toBe("chart.js")
		expect(kitFileOf("kit://chart.js")).toBe("chart.js")
		expect(kitFileOf("kit:./chart.js")).toBe("chart.js")
	})

	it("names nothing for any other reference", () => {
		for (const other of [
			"chart.js",
			"https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js",
			"//cdnjs.cloudflare.com/x.js",
			"data:text/javascript,1",
			"toolkit:chart.js",
			"kit:",
			undefined,
		]) {
			expect(kitFileOf(other), String(other)).toBeUndefined()
		}
	})
})

describe("inlineArtifactKit", () => {
	it("returns a page that names no kit file as it is, without reading the kit", async () => {
		const { read, asked } = fakeKit(KIT)
		const page = `<!doctype html><html><head><style>body{color:red}</style></head><body><script>1</script></body></html>`

		expect(await inlineArtifactKit(page, read)).toBe(page)
		expect(asked).toEqual([])
	})

	it("puts a kit script in its place, inline, without its source-map line, once", async () => {
		const { read } = fakeKit(KIT)
		const page = [
			"<p>before</p>",
			'<script src="kit:chart.js" defer></script>',
			"<script>new Chart()</script>",
			"<script src='KIT:/chart.js'></script>",
		].join("\n")

		const out = await inlineArtifactKit(page, read)

		expect(out).toBe(
			[
				"<p>before</p>",
				'<script data-kit="chart.js">!function(){window.Chart=function(){}}();\n\n</script>',
				"<script>new Chart()</script>",
				"<!-- kit:chart.js is above -->",
			].join("\n"),
		)
		expect(out).not.toContain("sourceMappingURL")
	})

	it("puts a kit stylesheet in its place, its fonts as data: URIs, and drops a preload the stylesheet makes needless", async () => {
		const { read } = fakeKit(KIT)
		const page = [
			'<link rel="preload" as="font" href="kit:fonts/fraunces-latin-wght-normal.woff2" crossorigin>',
			'<link rel="stylesheet" href="kit:fonts/fraunces.css">',
			'<link href="kit:kit.css" rel="stylesheet" media="screen">',
		].join("\n")

		const out = await inlineArtifactKit(page, read)

		expect(out).toBe(
			[
				"",
				`<style data-kit="fonts/fraunces.css">@font-face { font-family: "Fraunces"; src: url("${FONT_URI}") format("woff2"); }\n</style>`,
				'<style data-kit="kit.css" media="screen">:root { --kit-accent: #2b59c3; }\n</style>',
			].join("\n"),
		)
	})

	it("expands a kit @import and a kit url() inside the page's own style", async () => {
		const { read } = fakeKit(KIT)
		const page = `<style>
@import "kit:kit.css";
@import url('kit:fonts/fraunces.css') print;
@font-face { font-family: Mine; src: url(kit:fonts/fraunces-latin-wght-normal.woff2) format("woff2"), url(mine.woff) format("woff"); }
body { font-family: Mine, serif; }
</style>`

		const out = await inlineArtifactKit(page, read)

		expect(out).toContain(":root { --kit-accent: #2b59c3; }")
		expect(out).toContain(`@media print {\n@font-face { font-family: "Fraunces"; src: url("${FONT_URI}")`)
		// The page's own sources stay as written; only the kit's is placed.
		expect(out).toContain(`src: url("${FONT_URI}") format("woff2"), url(mine.woff) format("woff");`)
		expect(out).not.toMatch(/kit:/)
	})

	it("leaves a name the kit does not have, and every remote address, for the frame's policy to block", async () => {
		const { read } = fakeKit(KIT)
		const page = [
			'<script src="kit:chart.min.js"></script>',
			'<script src="kit:fonts/fraunces.css"></script>',
			'<link rel="stylesheet" href="kit:chart.js">',
			'<script src="https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js"></script>',
			'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces">',
		].join("\n")

		expect(await inlineArtifactKit(page, read)).toBe(page)
	})

	it("touches nothing inside a comment or inside another script", async () => {
		const { read, asked } = fakeKit(KIT)
		const page = [
			'<!-- <script src="kit:chart.js"></script> -->',
			`<script>document.body.insertAdjacentHTML("beforeend", '<link rel="stylesheet" href="kit:kit.css">')</script>`,
		].join("\n")

		expect(await inlineArtifactKit(page, read)).toBe(page)
		expect(asked).toEqual([])
	})

	it("escapes an end tag inside a library, and leaves out one that would still end the script early", async () => {
		const { read } = fakeKit({
			"ok.js": 'var a = "</script>"; var b = /<\\/script>/;',
			"bad.js": 'var c = "<!--"; var d = "<script>"; var e = 1;',
		})

		const out = await inlineArtifactKit('<script src="kit:ok.js"></script><script src="kit:bad.js"></script>', read)

		expect(out).toBe(
			'<script data-kit="ok.js">var a = "<\\/script>"; var b = /<\\/script>/;</script><script src="kit:bad.js"></script>',
		)
	})

	describe("Mermaid, drawn natively (REQ-CON-10, #1197)", () => {
		const MERMAID_KIT = { ...KIT, "mermaid.js": "window.mermaid = { initialize: function () {} };" }
		const NATIVE =
			'<script data-kit="mermaid.js" data-nx-native-mermaid>window.mermaid = { initialize: function () {} };</script>'

		it("adds the kit's Mermaid, started on load, after a page that holds a diagram's source and loads none", async () => {
			const { read } = fakeKit(MERMAID_KIT)
			const page = '<title>Flow</title>\n<pre class="mermaid">flowchart LR\n  A --> B\n</pre>'

			const out = await inlineArtifactKit(page, read)

			expect(out.startsWith(page + NATIVE)).toBe(true)
			expect(out.slice((page + NATIVE).length)).toMatch(
				/^<script data-nx-native-mermaid>[^<]*mermaid\.initialize\(\{ startOnLoad: true[^<]*<\/script>$/,
			)
		})

		it.each([
			['<div class="diagram mermaid wide">graph TD; A-->B</div>', true],
			["<pre class='mermaid'>graph TD; A-->B</pre>", true],
			["<pre class=mermaid>graph TD; A-->B</pre>", true],
			['<pre class="not-mermaid">graph TD</pre>', false],
			["<p>We draw a mermaid in <code>pre</code>.</p>", false],
			["<script>document.body.innerHTML = '<pre class=\"mermaid\">graph TD</pre>'</script>", false],
			['<!-- <pre class="mermaid">graph TD</pre> -->', false],
		])("finds a diagram's source in %s: %s", async (page, added) => {
			const { read } = fakeKit(MERMAID_KIT)
			expect((await inlineArtifactKit(page, read)).includes("data-nx-native-mermaid")).toBe(added)
		})

		it("keeps a page's own Mermaid setup when it names the kit's script", async () => {
			const { read } = fakeKit(MERMAID_KIT)
			const page =
				'<pre class="mermaid">graph TD; A-->B</pre><script src="kit:mermaid.js"></script><script>mermaid.initialize({ theme: "forest" })</script>'

			const out = await inlineArtifactKit(page, read)

			expect(out).not.toContain("data-nx-native-mermaid")
			expect(out.match(/data-kit="mermaid\.js"/g)).toHaveLength(1)
		})

		it("leaves the page as it is when the kit has no Mermaid", async () => {
			const { read } = fakeKit(KIT)
			const page = '<pre class="mermaid">graph TD; A-->B</pre>'
			expect(await inlineArtifactKit(page, read)).toBe(page)
		})
	})

	it("draws KaTeX's maths fonts from the kit's woff2 and asks for no .woff or .ttf", async () => {
		const out = await inlineArtifactKit('<link rel="stylesheet" href="kit:katex.css">', builtKitReader())

		expect(out).toContain('<style data-kit="katex.css">')
		expect(out).toMatch(/font-family:KaTeX_AMS;[^}]*src:url\("data:font\/woff2;base64,/)
		expect(out).not.toMatch(/url\((?!"data:)/)
		expect(out).not.toMatch(/\.ttf|\.woff\b/)
	})
})

describe("scriptDataIsSafe", () => {
	it("knows where the HTML parser ends a script", () => {
		expect(scriptDataIsSafe("var a = 1")).toBe(true)
		expect(scriptDataIsSafe('var a = "</script>"')).toBe(false)
		expect(scriptDataIsSafe('var a = "</SCRIPT >"')).toBe(false)
		expect(scriptDataIsSafe('var a = "</scripts>"')).toBe(true)
		// A comment opener alone, or closed before a script tag, is harmless.
		expect(scriptDataIsSafe('var a = "<!-->"; var b = "<script>"')).toBe(true)
		expect(scriptDataIsSafe("var a = /<!--/, b = /-->/, c = /<script(?=\\s|>)/")).toBe(true)
		// Opened and followed by a script tag, the parser would read past the real end tag.
		expect(scriptDataIsSafe('var a = "<!--"; var b = "<script>"')).toBe(false)
		expect(scriptDataIsSafe('var a = "<!-- <script>"; var b = 1')).toBe(false)
		// ...unless a script end tag or a comment closer comes first, as in an old inline-script guard.
		expect(scriptDataIsSafe('var a = "<!-- <script> </script> -->"')).toBe(true)
	})
})

describe('kit paths', () => {
  it('accepts only relative forward-slash paths that stay in the kit', () => {
    for (const ok of ['chart.js', 'fonts/fraunces.css', 'licenses/chart.js.txt']) expect(isSafeKitPath(ok), ok).toBe(true)
    for (const bad of ['../../main.js', '../main.js', 'fonts/../../x', './chart.js', '/etc/passwd', 'C:/x.js', 'fonts\\x.css', 'fonts//x.css', '%2e%2e/main.js', '', 'a\u0000b']) {
      expect(isSafeKitPath(bad), JSON.stringify(bad)).toBe(false)
    }
  })
})

describe('manifest validation', () => {
  const entry = { file: 'chart.js', name: 'Chart.js', version: '4.5.1', license: 'MIT', source: 'npm:chart.js@4.5.1/x', sha256: 'a'.repeat(64) }

  it('accepts a well-formed manifest', () => {
    expect(validateArtifactKitManifest({ name: 'kit', files: [entry] })).toEqual([])
  })

  it('names every problem', () => {
    expect(validateArtifactKitManifest(null)).toEqual(['the manifest is not an object'])
    expect(validateArtifactKitManifest({ files: [] })).toEqual(['the manifest lists no files'])
    const problems = validateArtifactKitManifest({
      files: [
        { ...entry, file: '../main.js' },
        { ...entry, version: '^4' },
        { ...entry, file: 'b.js', license: 'GPL-3.0' },
        { ...entry, file: 'c.js', sha256: 'xyz' },
        entry,
        entry,
      ],
    })
    expect(problems.join('\n')).toContain('files[0]: unsafe or missing file path')
    expect(problems.join('\n')).toContain('files[1]: version is not exact')
    expect(problems.join('\n')).toContain('files[2]: licence GPL-3.0 is not one the kit may ship')
    expect(problems.join('\n')).toContain('files[3]: sha256 is not 64 hex characters')
    expect(problems.join('\n')).toContain('files[5]: chart.js is listed twice')
  })
})

describe('the kit store (what the kit: protocol serves)', () => {
  let root: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexgile-kit-'))
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  /** A kit folder whose manifest lists `listed` (default: every file) with the files' real sha256. */
  const kit = (files: Record<string, string>, listed: string[] = Object.keys(files)) => {
    const dir = path.join(root, 'artifact-kit')
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(kitFilePath(dir, file)), { recursive: true })
      fs.writeFileSync(kitFilePath(dir, file), text)
    }
    const manifest = {
      name: 'test kit',
      files: listed.map(file => ({ file, name: file, version: '1.0.0', license: 'MIT', source: 'test', sha256: sha256Hex(Buffer.from(files[file] ?? '')) })),
    }
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
    return dir
  }

  it('finds the kit in the first candidate that has a manifest', () => {
    const shipped = kit({ 'chart.js': '1' })
    expect(locateArtifactKit([path.join(root, 'nowhere'), shipped])).toBe(shipped)
    expect(locateArtifactKit([path.join(root, 'nowhere')])).toBeUndefined()
  })

  it('reads only what the manifest lists, whatever its case', async () => {
    const dir = kit({ 'chart.js': 'window.Chart = 1', 'fonts/x.css': 'a{}', 'secret.txt': 'not in the kit' }, ['chart.js', 'fonts/x.css'])
    fs.writeFileSync(path.join(root, 'main.js'), 'outside')
    const store = createArtifactKitStore(dir)

    const chart = await store.read('CHART.JS')
    expect(chart.ok && chart.bytes.toString()).toBe('window.Chart = 1')
    expect((await store.read('fonts/x.css')).ok).toBe(true)
    expect(await store.read('secret.txt')).toMatchObject({ ok: false, reason: 'not-listed' })
    // Path traversal: nothing outside the kit resolves
    expect(await store.read('../main.js')).toMatchObject({ ok: false, reason: 'not-listed' })
    expect(await store.read('../../main.js')).toMatchObject({ ok: false, reason: 'not-listed' })
  })

  it('refuses a file whose bytes do not match the manifest sha256, with a clear message', async () => {
    const dir = kit({ 'chart.js': 'window.Chart = 1' })
    fs.writeFileSync(path.join(dir, 'chart.js'), 'window.Chart = "tampered"')
    const result = await createArtifactKitStore(dir).read('chart.js')
    expect(result).toMatchObject({ ok: false, reason: 'integrity' })
    expect(!result.ok && result.message).toContain('kit:chart.js failed its integrity check')
    // The inliner then leaves the page's reference as written, and reports the failure
    const problems: string[] = []
    const read = kitReaderOf(createArtifactKitStore(dir), failure => problems.push(failure.reason))
    expect(await inlineArtifactKit('<script src="kit:chart.js"></script>', read)).toBe('<script src="kit:chart.js"></script>')
    expect(problems).toEqual(['integrity'])
  })

  it('says a listed file is missing, and that there is no kit', async () => {
    const dir = kit({ 'chart.js': '1' })
    fs.rmSync(path.join(dir, 'chart.js'))
    expect(await createArtifactKitStore(dir).read('chart.js')).toMatchObject({ ok: false, reason: 'missing' })
    expect(await createArtifactKitStore(undefined).read('chart.js')).toMatchObject({ ok: false, reason: 'no-kit' })
    expect(await createArtifactKitStore(path.join(root, 'nowhere')).read('chart.js')).toMatchObject({ ok: false, reason: 'no-kit' })
  })

  it('serves a stylesheet self-contained, its fonts as data: URIs', async () => {
    const dir = kit({ 'fonts/f.css': '@font-face { font-family: "F"; src: url(f.woff2) format("woff2"), url(f.woff) format("woff"); }', 'fonts/f.woff2': 'WOFF2' })
    const css = await kitStylesheetText('fonts/f.css', kitReaderOf(createArtifactKitStore(dir)))
    expect(css).toBe(`@font-face { font-family: "F"; src: url("data:font/woff2;base64,${Buffer.from('WOFF2').toString('base64')}") format("woff2"); }`)
  })

  it('places a kit file by each platform\'s rules', () => {
    expect(kitFilePath('C:\\Program Files\\Nexgile Code\\resources\\artifact-kit', 'fonts/x.woff2', path.win32)).toBe('C:\\Program Files\\Nexgile Code\\resources\\artifact-kit\\fonts\\x.woff2')
    expect(kitFilePath('/opt/nexgile/resources/artifact-kit', 'fonts/x.woff2', path.posix)).toBe('/opt/nexgile/resources/artifact-kit/fonts/x.woff2')
  })
})
