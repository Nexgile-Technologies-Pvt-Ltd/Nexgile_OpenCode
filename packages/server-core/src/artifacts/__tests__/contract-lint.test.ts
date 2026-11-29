import { describe, expect, it } from "bun:test"
import { join } from "node:path"
import { AGENT_RESOURCES_ROOT } from "@nexgile/agent-resources"
import { DESIGN_TEMPLATES } from "@nexgile/shared/artifacts/design-templates"
import {
	contractCheckHeader,
	contractCheckText,
	contractRefusalText,
	FIX_PASS_FINDINGS_STAY,
	isBlockingFinding,
	lintAppContract,
	lintPageContract,
	PAGE_MAX_BYTES,
	PAGE_TITLE_WITHIN_BYTES,
	PHONE_WIDTH_PX,
	type ContractFindingKind,
} from "../contract-lint"

/**
 * The page contract lint (ART-19, #252; ported from the Coding Agent's pageContractLint.spec.ts, AR-3): one fixture page per finding, each
 * the clean page below with one thing broken, and the clean page itself,
 * which finds nothing.
 */

/** A page that keeps the contract: tokens in both themes, a body background, the phone's gutter, no dialogs or network. */
const CLEAN = `<title>Failing Tests Report</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
	:root {
		color-scheme: light;
		--bg: #f6f7f9;
		--surface: #ffffff;
		--text: #1b1f27;
		--muted: rgb(89 98 115);
		--accent: hsl(222 64% 47%);
		--shadow: 0 1px 2px rgb(16 24 40 / 0.06);
		--font-body: system-ui, sans-serif;
	}
	@media (prefers-color-scheme: dark) {
		:root:not([data-theme="light"]) {
			color-scheme: dark;
			--bg: #0f1218;
			--surface: #171b23;
			--text: #e6e9ef;
			--muted: rgb(154 163 178);
			--accent: hsl(222 100% 75%);
			--shadow: 0 1px 2px rgb(0 0 0 / 0.4);
		}
	}
	:root[data-theme="dark"] {
		color-scheme: dark;
		--bg: #0f1218;
		--surface: #171b23;
		--text: #e6e9ef;
		--muted: rgb(154 163 178);
		--accent: hsl(222 100% 75%);
		--shadow: 0 1px 2px rgb(0 0 0 / 0.4);
	}
	body {
		margin: 0;
		background: var(--bg);
		color: var(--text);
		font-family: var(--font-body);
		padding-inline: max(16px, env(safe-area-inset-left, 0px)) max(16px, env(safe-area-inset-right, 0px));
		padding-block: 24px;
	}
	main { max-width: 960px; margin: 0 auto; }
	.cards { display: flex; flex-wrap: wrap; gap: 12px; }
	.cards > * { min-width: 0; flex: 1 1 240px; background: var(--surface); box-shadow: var(--shadow); }
	.wrap { overflow-x: auto; }
	table { min-width: 640px; border-collapse: collapse; }
	th { color: var(--muted, #596273); text-align: left; }
	a { color: var(--accent); }
	.hero { width: 1200px; max-width: 100%; }
	@media (min-width: 1000px) { .side { width: 420px; } }
	@font-face { font-family: Local; src: url(data:font/woff2;base64,AAAA); }
</style>
<main>
	<h1>Failing tests</h1>
	<div class="cards"><section>3 fail</section><section>12 pass</section></div>
	<div class="wrap"><table><tr><th>Test</th><td>login</td></tr></table></div>
	<img src="data:image/png;base64,iVBORw0KGgo=" alt="">
	<img src="assets/logo.png" alt="Logo">
	<a href="https://example.com/docs">Docs</a>
	<button type="button" onclick="document.getElementById('note').hidden = false">Show</button>
	<p id="note" hidden>Kept for a week.</p>
</main>
<script>
	// A comment that says alert() and print() and fetch() is no call.
	var saved = null
	try { saved = localStorage.getItem("tab") } catch (refused) {}
	var chart = { print: function () {} }
	chart.print()
	document.querySelector("form")?.addEventListener("submit", function (event) { event.preventDefault() })
</script>
<script type="application/json">{"fetch(": "https://example.com/data.json"}</script>`

/** The clean page with `from` replaced by `to`; the replacement must happen. */
function broken(from: string, to: string): string {
	expect(CLEAN, from).toContain(from)
	return CLEAN.replace(from, to)
}

const kinds = (html: string): ContractFindingKind[] => lintPageContract(html).map((finding) => finding.kind)
const textOf = (html: string, kind: ContractFindingKind) =>
	lintPageContract(html).find((finding) => finding.kind === kind)?.text

describe("lintPageContract", () => {
	it("finds nothing on a page that keeps the contract", () => {
		expect(lintPageContract(CLEAN)).toEqual([])
	})

	describe("one page per finding", () => {
		const cases: Array<[string, ContractFindingKind, string, RegExp]> = [
			["a missing name", "name", broken("<title>Failing Tests Report</title>", ""), /no <title>/],
			[
				"a five-word name",
				"name",
				broken("<title>Failing Tests Report</title>", "<title>The Failing Tests Of Main</title>"),
				/"The Failing Tests Of Main" is 5 words; a name is 2 to 4 words/,
			],
			[
				"a raw colour outside the tokens",
				"colour",
				broken("a { color: var(--accent); }", "a { color: #333; }"),
				/a colour is written in place, not as a :root token: "color: #333" in "a"/,
			],
			[
				"a colour only in the dark block",
				"darkOnly",
				broken(
					':root[data-theme="dark"] {\n\t\tcolor-scheme: dark;',
					':root[data-theme="dark"] {\n\t\tcolor-scheme: dark;\n\t\t--glow: #7ea2ff;',
				),
				/--glow is defined only in a dark block, so the light theme has no value for it/,
			],
			[
				"no body background",
				"background",
				broken("background: var(--bg);", ""),
				/the body has no explicit background/,
			],
			[
				"a 1200 px fixed width",
				"width",
				broken("main { max-width: 960px;", "main { width: 1200px;"),
				/a fixed width wider than a phone \(390 px\): "width: 1200px" in "main"/,
			],
			[
				"alert(",
				"alert",
				broken("var saved = null", 'alert("Saved")\n\tvar saved = null'),
				/the page calls alert\(\) on line \d+, and a page opens no dialogs/,
			],
			[
				"print()",
				"print",
				broken(
					'<button type="button" onclick="document',
					'<button type="button" onclick="window.print(); document',
				),
				/the page calls window\.print\(\)\. Offer no printing/,
			],
			[
				"fetch(",
				"fetch",
				broken(
					"var saved = null",
					'fetch("data.json").then(function (r) { return r.json() })\n\tvar saved = null',
				),
				/No network: the page uses fetch, and nothing loads from the network/,
			],
			[
				"a remote src",
				"remote",
				broken("assets/logo.png", "https://example.com/logo.png"),
				/the page loads an address from the network, which the viewer blocks: src="https:\/\/example\.com\/logo\.png"/,
			],
		]

		it.each(cases)("%s", (_, kind, page, text) => {
			expect(kinds(page)).toEqual([kind])
			expect(textOf(page, kind)).toMatch(text)
		})
	})

	describe("the name", () => {
		it("is the page's <title>, 2 to 4 words, never one word alone", () => {
			const one = broken("<title>Failing Tests Report</title>", "<title>Report</title>")
			expect(textOf(one, "name")).toContain('"Report" is 1 word')
			expect(kinds(broken("<title>Failing Tests Report</title>", "<title>Build — Times</title>"))).toEqual([])
			expect(
				kinds(broken("<title>Failing Tests Report</title>", "<title> Q3 Revenue by Region </title>")),
			).toEqual([])
		})

		it("in a script written without spaces, one run of 2 to 16 characters is a name", () => {
			for (const title of ["週次レポート", "Q3 計画", "แผนการเปิดตัว"]) {
				expect(kinds(broken("<title>Failing Tests Report</title>", `<title>${title}</title>`)), title).toEqual([])
			}
			expect(kinds(broken("<title>Failing Tests Report</title>", "<title>計</title>"))).toEqual(["name"])
		})

		it("is empty, or comes after the first 8 KB, behind a long style", () => {
			expect(textOf(broken("<title>Failing Tests Report</title>", "<title> </title>"), "name")).toContain(
				"an empty <title>",
			)
			const late = `<style>${"/* padding */".repeat(PAGE_TITLE_WITHIN_BYTES / 10)}</style>\n${CLEAN}`
			expect(kinds(late)).toEqual(["name"])
			expect(textOf(late, "name")).toBe(
				'Name: the <title> "Failing Tests Report" comes after the first 8 KB of the page; put it first.',
			)
		})

		it("is not an SVG's own <title>", () => {
			const svg = broken(
				"<title>Failing Tests Report</title>",
				'<svg viewBox="0 0 10 10" role="img"><title>Bar</title></svg>',
			)
			expect(kinds(svg)).toContain("name")
		})
	})

	describe("the themes", () => {
		it("takes colours on :root and html as tokens, also under the dark query and data-theme", () => {
			const html = broken(':root[data-theme="dark"]', 'html[data-theme="dark"]')
			expect(kinds(html)).toEqual([])
		})

		it("finds named colours where a colour goes, in style attributes, gradients and non-root tokens", () => {
			const page = broken(
				'<p id="note" hidden>',
				'<p style="color: white; background: linear-gradient(red, transparent)" class="tone" id="note" hidden>',
			)
			const tokens = broken(".wrap { overflow-x: auto; }", ".wrap { overflow-x: auto; --tone: #0a0; }")

			expect(textOf(page, "colour")).toContain(
				'2 colours are written in place, not as a :root token: "color: white" in a style attribute on <p>; "background: linear-gradient(red, transparent)" in a style attribute on <p>',
			)
			expect(textOf(tokens, "colour")).toContain('"--tone: #0a0" in ".wrap"')
		})

		it("leaves a token's fallback, a font named like a colour and currentColor alone", () => {
			const page = broken(
				"a { color: var(--accent); }",
				'a { color: var(--accent, red); fill: currentColor; font-family: "Tan", serif; transition: color 0.2s; }',
			)
			expect(kinds(page)).toEqual([])
		})

		it("finds a colour written in place in a dark block too", () => {
			const page = broken(
				"@media (prefers-color-scheme: dark) {",
				"@media (prefers-color-scheme: dark) {\n\t\tbody { border-color: #222; }",
			)
			expect(textOf(page, "colour")).toContain('"border-color: #222" in "body"')
		})

		it("needs the body's background outside the dark blocks, in a rule or on <body> itself", () => {
			const none = broken("background: var(--bg);", "")
			const darkOnly = none.replace(
				"@media (prefers-color-scheme: dark) {",
				"@media (prefers-color-scheme: dark) {\n\t\tbody { background: var(--bg); }",
			)

			expect(kinds(darkOnly)).toEqual(["background"])
			expect(kinds(none.replace("<main>", '<body style="background: var(--bg)"><main>'))).toEqual([])
			expect(
				kinds(none.replace("main { max-width", "html, body { background: var(--bg); }\n\tmain { max-width")),
			).toEqual([])
		})
	})

	describe("the phone width", () => {
		it("finds a min-width, a width in rem and a cell's width attribute, naming three and counting the rest", () => {
			const page = broken(
				"main { max-width: 960px;",
				"main { max-width: 960px; } .board { min-width: 600px; } .side { width: 30rem; } .y { width: 800px; } .x {",
			).replace("<td>login</td>", '<td width="1000">login</td>')
			const text = textOf(page, "width")!

			expect(text).toContain('"min-width: 600px" in ".board"')
			expect(text).toContain('"width: 30rem" in ".side"')
			expect(text).toContain("; and 1 more.")
		})

		it("leaves a phone-wide box, a table in a scroll box and a wide screen's own rules alone", () => {
			expect(kinds(broken("main { max-width: 960px;", `main { width: ${PHONE_WIDTH_PX}px;`))).toEqual([])
			// The clean page's table has a min-width of 640 px inside .wrap { overflow-x: auto }.
			expect(kinds(broken(".wrap { overflow-x: auto; }", ""))).toEqual(["width"])
		})

		// #1141: a scroll box elsewhere on the page (a code block's) does not make a table outside it scroll.
		it("finds a wide table outside its scroll box while another element scrolls, and leaves one inside a box alone", () => {
			const outside = broken('<div class="wrap"><table>', "<pre>npm test</pre><div><table>").replace(
				".wrap { overflow-x: auto; }",
				"pre { overflow-x: auto; }",
			)
			expect(textOf(outside, "width")).toContain('"min-width: 640px" in "table"')

			const styled = broken('<div class="wrap"><table>', '<div style="overflow-x: auto"><table>').replace(
				".wrap { overflow-x: auto; }",
				"pre { overflow-x: auto; }",
			)
			expect(kinds(styled)).toEqual([])

			const attribute = broken("<table>", '<table width="1000">')
			expect(kinds(attribute)).toEqual([])
			expect(textOf(attribute.replace('<div class="wrap">', "<div>"), "width")).toContain(
				'width="1000" on <table>',
			)
		})

		it("takes a table the page's script builds as scrolling when the page has a scroll box", () => {
			const built = broken("table { min-width: 640px;", ".chart table { min-width: 640px;")
			expect(kinds(built)).toEqual([])
		})
	})

	describe("the scripts", () => {
		it("finds confirm and prompt as dialogs, and XMLHttpRequest and WebSocket as the network", () => {
			const page = broken(
				"var saved = null",
				'if (confirm("Sure?")) prompt("Name")\n\tvar x = new XMLHttpRequest(); new WebSocket("wss://x")\n\tvar saved = null',
			)
			expect(textOf(page, "alert")).toMatch(/the page calls confirm\(\) on line \d+, prompt\(\) on line \d+/)
			expect(textOf(page, "fetch")).toContain("the page uses new XMLHttpRequest, new WebSocket")
		})
	})

	describe("the network", () => {
		it("finds remote scripts, stylesheets, CSS urls, imports and srcset, never a link out", () => {
			const page = broken(
				"<main>",
				'<link rel="stylesheet" href="https://fonts.example.com/css"><script src="//cdn.example.com/x.js"></script><main>',
			).replace(
				"@font-face { font-family: Local; src: url(data:font/woff2;base64,AAAA); }",
				'@import url("https://cdn.example.com/a.css"); .bg { background-image: url(http://example.com/b.png); }',
			)
			const code = textOf(page, "remoteScript")!
			const text = textOf(page, "remote")!

			expect(kinds(page)).toEqual(["remoteScript", "remote"])
			expect(code).toContain("3 scripts, stylesheets or fonts")
			expect(code).toMatch(/href="https:\/\/fonts\.example\.com\/css" on <link> \(line \d+\)/)
			expect(code).toMatch(/src="\/\/cdn\.example\.com\/x\.js" on <script> \(line \d+\)/)
			expect(code).toContain("@import https://cdn.example.com/a.css")
			expect(text).toContain("url(http://example.com/b.png)")
			expect(text).not.toContain("example.com/docs")
		})
	})

	describe("diagrams (ART-DIA-006, #1227)", () => {
		const GOOD_DIAGRAM = [
			'<figure><svg viewBox="0 0 400 120" role="img" aria-label="A request goes from the client to the API">',
			'<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker></defs>',
			'<rect x="10" y="40" width="100" height="40" fill="none" stroke="currentColor"/><text x="60" y="64" font-size="12" text-anchor="middle" fill="currentColor">Client</text>',
			'<line x1="110" y1="60" x2="290" y2="60" stroke="currentColor" marker-end="url(#head)"/><text x="200" y="52" font-size="11px" fill="currentColor">GET /orders</text>',
			'<rect x="290" y="40" width="100" height="40" fill="none" stroke="currentColor"/><text x="340" y="64" style="font-size: 13px" fill="currentColor">API</text>',
			"</svg><figcaption>The one call the page makes.</figcaption></figure>",
		].join("")
		const withDiagram = (diagram: string) => broken("<h1>Failing tests</h1>", `<h1>Failing tests</h1>${diagram}`)

		it("leaves a diagram that keeps the rules alone, and icons with no text or hidden from readers", () => {
			const icons =
				'<svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 4h16v16H4z" fill="currentColor"/></svg>' +
				'<svg aria-hidden="true" viewBox="0 0 24 24"><text x="2" y="20" font-size="9">!</text></svg>'
			expect(kinds(withDiagram(GOOD_DIAGRAM + icons))).toEqual([])
		})

		it("finds text sized outside 11 to 13 px, in an attribute or a style", () => {
			const page = withDiagram(
				GOOD_DIAGRAM.replace('font-size="11px"', 'font-size="10.5"').replace(
					"font-size: 13px",
					"font-size: 19px",
				),
			)
			expect(kinds(page)).toEqual(["diagram"])
			const text = textOf(page, "diagram")!
			expect(text).toContain('the SVG "A request goes from the client to the API" sets text at 10.5px, 19px')
			expect(text).toContain("text 11 to 13 px")
		})

		it("finds text the page's stylesheet sizes outside 11 to 13 px, by a class on the text or a text selector", () => {
			const page = withDiagram(
				GOOD_DIAGRAM.replace(
					'<text x="200" y="52" font-size="11px"',
					'<text x="200" y="52" class="lane-label"',
				),
			).replace(
				"main { max-width: 960px; margin: 0 auto; }",
				"main { max-width: 960px; margin: 0 auto; }\n\t.lane-label { font-size: 10px; }\n\t.chart text { font-size: 9px; }\n\t.caption { font-size: 10px; }",
			)
			expect(kinds(page)).toEqual(["diagram"])
			const text = textOf(page, "diagram")!
			expect(text).toContain("sets text at 10px (.lane-label), 9px (.chart text)")
			expect(text).not.toContain(".caption")
		})

		it("finds a style or script inside the SVG, no viewBox, no role and label, and no figure with a caption", () => {
			const page = withDiagram(
				GOOD_DIAGRAM.replace(
					'viewBox="0 0 400 120" role="img" aria-label="A request goes from the client to the API"',
					"",
				)
					.replace("<defs>", "<style>text { fill: currentColor }</style><defs>")
					.replace("<figcaption>The one call the page makes.</figcaption>", ""),
			)
			expect(kinds(page)).toEqual(["diagram"])
			const text = textOf(page, "diagram")!
			expect(text).toContain("SVG 1 holds <style>")
			expect(text).toContain("SVG 1 has no viewBox")
			expect(text).toContain('SVG 1 has no role="img" with an aria-label')
			expect(text).toContain("and 1 more")
			expect(text).toContain("one <figure> with a <figcaption> around it")
		})

		describe("hues (ART-DIA-005, #1228)", () => {
			const withRules = (page: string, rules: string) =>
				page.replace(
					"main { max-width: 960px; margin: 0 auto; }",
					`main { max-width: 960px; margin: 0 auto; }\n\t${rules}`,
				)

			it("leaves a diagram in currentColor and greys with one hue, from a token, for what carries the meaning", () => {
				const page = withRules(
					withDiagram(
						GOOD_DIAGRAM.replace('<line x1="110"', '<line class="hot" x1="110"').replace(
							'fill="none" stroke="currentColor"/><text x="340"',
							'fill="none" style="stroke: var(--muted)"/><text x="340"',
						),
					),
					".hot { stroke: var(--accent); }\n\t.hot-fill { fill: var(--accent-tint); }\n\t:root { --accent-tint: hsl(222 64% 97%); }",
				)
				expect(kinds(page)).toEqual([])
			})

			it("finds a diagram with arrows painted in two hues, read through the page's tokens", () => {
				const page = withRules(
					withDiagram(
						GOOD_DIAGRAM.replace('<line x1="110"', '<line class="fail" x1="110"').replace(
							'<text x="340"',
							'<text class="node" x="340"',
						),
					),
					".fail { stroke: var(--bad); }\n\tsvg .node { fill: var(--accent); }\n\t:root { --bad: #b3261e; }",
				)
				expect(kinds(page)).toEqual(["diagram"])
				const text = textOf(page, "diagram")!
				expect(text).toContain(
					'the SVG "A request goes from the client to the API" paints in 2 hues (--bad #b3261e, --accent hsl(222 64% 47%))',
				)
				expect(text).toContain("strokes and text in currentColor, and one hue only")
			})

			it("counts a hue written on the SVG itself, and leaves a drawing with no arrows (a chart) alone", () => {
				const arrows = withDiagram(
					GOOD_DIAGRAM.replace(
						'<rect x="10" y="40" width="100" height="40" fill="none"',
						'<rect x="10" y="40" width="100" height="40" fill="var(--accent)"',
					),
				)
				expect(kinds(arrows)).toEqual([])
				const twoHues = withRules(
					withDiagram(
						GOOD_DIAGRAM.replace(
							'<rect x="290" y="40" width="100" height="40" fill="none"',
							'<rect x="290" y="40" width="100" height="40" fill="var(--warn)"',
						).replace(
							'<rect x="10" y="40" width="100" height="40" fill="none"',
							'<rect x="10" y="40" width="100" height="40" fill="var(--accent)"',
						),
					),
					":root { --warn: #8a5a12; }",
				)
				expect(textOf(twoHues, "diagram")).toContain(
					"paints in 2 hues (--accent hsl(222 64% 47%), --warn #8a5a12)",
				)
				const chart = withRules(
					withDiagram(
						GOOD_DIAGRAM.replace(/<defs>.*<\/defs>/, "")
							.replace(' marker-end="url(#head)"', "")
							.replace(
								'<rect x="10" y="40" width="100" height="40" fill="none"',
								'<rect x="10" y="40" width="100" height="40" fill="var(--warn)"',
							)
							.replace(
								'<rect x="290" y="40" width="100" height="40" fill="none"',
								'<rect x="290" y="40" width="100" height="40" fill="var(--accent)"',
							),
					),
					":root { --warn: #8a5a12; }",
				)
				expect(kinds(chart)).toEqual([])
			})
		})
	})

	describe("the hash (ART-SAFE-021, #1222)", () => {
		it("finds a #/path or a query string in a link's href", () => {
			const page = broken(
				'<a href="https://example.com/docs">Docs</a>',
				'<a href="https://example.com/docs">Docs</a> <a href="#/builds/main">Main</a> <a href="#kind=todo&q=x">Todos</a>',
			)
			expect(kinds(page)).toEqual(["hash"])
			const text = textOf(page, "hash")!
			expect(text).toContain('href="#/builds/main"')
			expect(text).toContain('href="#kind=todo&q=x"')
			expect(text).toContain("Keep only a plain #name there")
		})

		it("finds a #/path in a script, and a URLSearchParams query string read from and written to location.hash", () => {
			const page = broken(
				"var saved = null",
				[
					'var raw = location.hash.replace(/^#/, "")',
					"var params = new URLSearchParams(raw)",
					'params.set("kind", "todo")',
					'history.replaceState(null, "", "#" + params.toString())',
					'if (!raw) location.hash = "#/board"',
					"var saved = null",
				].join("\n\t"),
			)
			expect(kinds(page)).toEqual(["hash"])
			const text = textOf(page, "hash")!
			expect(text).toContain('"#/board"')
			expect(text).toContain("a URLSearchParams query string kept in location.hash")
		})

		it("leaves a plain #name alone, in links and in location.hash, and URLSearchParams that never touches the hash", () => {
			const page = broken(
				"var saved = null",
				[
					'location.hash = "#fixme"',
					'history.replaceState(null, "", "#builds")',
					'var q = new URLSearchParams("a=1").get("a")',
					"var saved = null",
				].join("\n\t"),
			).replace(
				'<a href="https://example.com/docs">Docs</a>',
				'<a href="https://example.com/docs">Docs</a> <a href="#top">Top</a> <a href="#">Home</a> <a href="#fixme-2">Fix</a>',
			)
			expect(kinds(page)).toEqual([])
		})
	})

	describe("the size (#1206)", () => {
		/** The clean page padded with a comment to exactly `bytes` bytes, as a page of data: URIs would be. */
		const ofSize = (bytes: number) => {
			const padded = `${CLEAN}\n<!-- `
			const end = " -->"
			return padded + "x".repeat(bytes - Buffer.byteLength(padded + end, "utf8")) + end
		}

		it("finds nothing at the limit itself", () => {
			const page = ofSize(PAGE_MAX_BYTES)
			expect(Buffer.byteLength(page, "utf8")).toBe(PAGE_MAX_BYTES)
			expect(kinds(page)).toEqual([])
		})

		it("finds a page one byte over the limit, saying the viewer does not open it", () => {
			const page = ofSize(PAGE_MAX_BYTES + 1)
			expect(kinds(page)).toEqual(["size"])
			expect(textOf(page, "size")).toBe(
				`Size: the page's file is 5.0 MB (${PAGE_MAX_BYTES + 1} bytes), over the 5 MB (${PAGE_MAX_BYTES} bytes) a page may be, its data: URIs included, so the viewer does not open it. Make images smaller or fewer.`,
			)
		})

		it("counts bytes, not characters", () => {
			const page = ofSize(PAGE_MAX_BYTES - 1).replace("xx", "é")
			expect(page.length).toBe(PAGE_MAX_BYTES - 2)
			expect(Buffer.byteLength(page, "utf8")).toBe(PAGE_MAX_BYTES - 1)
			expect(kinds(page)).toEqual([])
			expect(kinds(`${page}éé`)).toEqual(["size"])
		})
	})
})

describe("contractCheckText", () => {
	it("says the check found nothing", () => {
		expect(contractCheckText(1, [])).toBe(`${contractCheckHeader(1)} no findings.`)
		expect(contractCheckHeader(1)).toBe("Page contract check of version 1:")
	})

	it("lists what it found, says the version is saved, and asks for one fix pass", () => {
		const text = contractCheckText(2, lintPageContract(broken("background: var(--bg);", "")))

		expect(text.split("\n")[0]).toBe(
			"Page contract check of version 2: 1 finding. Version 2 is saved as it is.",
		)
		expect(text).toContain("\n- Themes: the body has no explicit background")
		expect(text).toContain("Fix them in one update of this artifact")
		expect(text).toContain("never update the artifact again only for these findings")
	})

	// #1245: the fix pass's own version leaves what it finds, rather than asking for one more update.
	it("on the fix pass's version, says the findings stay", () => {
		const findings = lintPageContract(broken("background: var(--bg);", ""))
		const text = contractCheckText(3, findings, { fixPass: true })

		expect(text.split("\n")[0]).toBe(
			"Page contract check of version 3: 1 finding. Version 3 is saved as it is.",
		)
		expect(text.split("\n").at(-1)).toBe(FIX_PASS_FINDINGS_STAY)
		expect(text).not.toContain("Fix them")
		expect(contractCheckText(3, [], { fixPass: true })).toBe(`${contractCheckHeader(3)} no findings.`)
	})
})

describe("what this issue adds (ART-19)", () => {
	it("finds a page with no viewport meta", () => {
		const page = broken('<meta name="viewport" content="width=device-width, initial-scale=1">\n', "")
		expect(kinds(page)).toEqual(["viewport"])
		expect(textOf(page, "viewport")).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
	})

	it("names the line of a dialog call", () => {
		const page = `<title>Status page here</title>\n<meta name="viewport" content="width=device-width">\n<style>body{background:var(--bg)}:root{--bg:#fff}</style>\n<script>\n  var x = 1\n  alert('hi')\n</script>`
		expect(textOf(page, "alert")).toContain("alert() on line 6")
	})

	it("finds a download the page starts by itself, and leaves one started by a click", () => {
		const auto = broken("var saved = null", 'var a = document.createElement("a"); a.download = "x.csv"; a.href = "data:,1"; a.click()\n\tvar saved = null')
		expect(kinds(auto)).toEqual(["download"])
		const onClick = broken(
			"var saved = null",
			'document.querySelector("button").addEventListener("click", function () { var a = document.createElement("a"); a.download = "x.csv"; a.click() })\n\tvar saved = null',
		)
		expect(kinds(onClick)).toEqual([])
	})

	it("refuses size, outside scripts and dialogs; the rest are style findings", () => {
		const blocking = lintPageContract(
			broken("var saved = null", 'alert("x")\n\tvar saved = null').replace("<main>", '<script src="https://cdn.example.com/x.js"></script><main>'),
		)
		expect(blocking.filter(isBlockingFinding).map((f) => f.kind)).toEqual(["alert", "remoteScript"])
		expect(lintPageContract(broken("background: var(--bg);", "")).filter(isBlockingFinding)).toEqual([])
		expect(contractRefusalText(blocking.filter(isBlockingFinding))).toMatch(/nothing was written:\n- Frame limits/)
	})

	it("treats a font from the network as code; different letter case for the same value is not reported", () => {
		const font = broken(
			"@font-face { font-family: Local; src: url(data:font/woff2;base64,AAAA); }",
			"@font-face { font-family: Remote; src: url(https://fonts.example.com/a.woff2); }",
		)
		expect(kinds(font)).toEqual(["remoteScript"])
		// BODY, Background-Color and VAR() in capitals, and a dark query in capitals, are the same rules
		const capitals = broken("background: var(--bg);", "").replace(
			"main { max-width",
			'BODY { Background-Color: VAR(--bg); }\n\t@MEDIA (PREFERS-COLOR-SCHEME: DARK) { :ROOT:not([data-theme="light"]) { --Accent-2: #ABCDEF; } }\n\t:root { --Accent-2: #abcdef; }\n\tmain { max-width',
		)
		expect(kinds(capitals)).toEqual([])
	})
})

describe("the designed templates (ART-15, ART-53)", () => {
	it.each(DESIGN_TEMPLATES.map((template) => template.id))("%s has no findings", async (name) => {
		const path = join(AGENT_RESOURCES_ROOT, "resources", "docs", "artifact-templates", `${name}.html`)
		expect(lintPageContract(await Bun.file(path).text())).toEqual([])
	})
})

describe("rows a page keeps", () => {
	const kinds = (html: string) => lintPageContract(html).map((finding) => finding.kind)
	const tracker = (script: string) =>
		`${CLEAN.replace("</style>", '</style><meta name="nexgile-capabilities" content="db">')}<form id="add"><input name="name"><button>Add</button></form><script>${script}</script>`

	it("finds a page with a form that reads its rows but never writes one", () => {
		// A real model's tracker: new candidates went into an in-page list only
		const readsOnly = tracker("async function load() { const rows = await nexgile.db.list('candidates'); draw(rows) } document.getElementById('add').addEventListener('submit', e => { list.unshift(e); draw() })")
		expect(kinds(readsOnly)).toContain("rows")
	})

	it("finds nothing once the page saves what the person adds, or keeps no rows", () => {
		expect(kinds(tracker("nexgile.db.watch('c', draw); form.addEventListener('submit', () => window.nexgile.db.add('c', { name }))"))).not.toContain("rows")
		expect(kinds(`${CLEAN}<form><input></form>`)).not.toContain("rows")
	})
})

describe("icons (ART-63, #305)", () => {
	const ICONS = '<p><i data-lucide="zap" aria-hidden="true"></i> Fast <i data-lucide="circle-check"></i> Done</p>'
	const withIcons = (head: string, script: string, icons = ICONS) => broken("<main>", `${head}<main>${icons}`).replace("</main>", `</main>${script}`)

	it("finds nothing on a page that loads kit:icons.js, calls createIcons() and names real icons", () => {
		expect(kinds(withIcons('<script src="kit:icons.js"></script>', "<script>lucide.createIcons()</script>"))).toEqual([])
	})

	it("finds icons on a page that does not load the kit's Lucide, or never draws them", () => {
		expect(textOf(withIcons("", "<script>lucide.createIcons()</script>"), "icons")).toContain('the page has 2 <i data-lucide> but does not load <script src="kit:icons.js"></script>')
		expect(textOf(withIcons('<script src="kit:icons.js"></script>', ""), "icons")).toContain("never calls lucide.createIcons()")
	})

	it("names an icon the set lacks and the closest real one", () => {
		const page = withIcons(
			'<script src="kit:icons.js"></script>',
			"<script>lucide.createIcons()</script>",
			'<i data-lucide="arrowRight"></i><i data-lucide="rocket-ship"></i><i data-lucide="rocket-ship"></i><i data-lucide="users"></i>',
		)
		expect(kinds(page)).toEqual(["icons"])
		expect(textOf(page, "icons")).toContain('2 icon names are not in the kit\'s Lucide, so they draw nothing: "arrowRight" (closest: "arrow-right"); "rocket-ship" (closest: "rocket")')
		expect(isBlockingFinding(lintPageContract(page)[0]!)).toBe(false)
	})

	it("says what is wrong with an empty name, a leading space and an unfilled placeholder, and reads no <template>", () => {
		const page = (body: string) => withIcons('<script src="kit:icons.js"></script>', "<script>lucide.createIcons()</script>", body)
		// Lucide drops a trailing space but keeps a leading one (checked in Chromium with the kit's icons.js)
		expect(kinds(page('<i data-lucide="check "></i>'))).toEqual([])
		expect(textOf(page('<i data-lucide=" check"></i>'), "icons")).toContain('an icon name starts with a space, which Lucide keeps, so it draws nothing: " check" (write "check")')
		expect(textOf(page('<i data-lucide=""></i><i data-lucide="  "></i>'), "icons")).toContain("2 <i data-lucide> name no icon, so they draw nothing")
		const placeholder = textOf(page('<i data-lucide="${name}"></i><i data-lucide="{{icon}}"></i>'), "icons")
		expect(placeholder).toContain('2 icon names are template placeholders that nothing fills in')
		expect(placeholder).not.toContain("closest")
		expect(kinds(page('<template id="row"><i data-lucide="${item.icon}"></i></template>'))).toEqual([])
	})
})

describe("an in-page modal (ART-77, #319)", () => {
	it("allows <dialog> opened with showModal() and closed with close(), and still finds alert, confirm and prompt", () => {
		const modal = broken(
			"</main>",
			'<button type="button" id="open">Open</button><dialog id="d" class="ui-modal"><form method="dialog"><button>Close</button></form></dialog></main><script>document.getElementById("open").addEventListener("click", () => document.getElementById("d").showModal()); document.getElementById("d").close()</script>',
		)
		expect(kinds(modal)).toEqual([])
		expect(kinds(modal.replace("showModal()", 'showModal(); confirm("Sure?")'))).toEqual(["alert"])
	})
})

describe("the page contract of an app (ART-73)", () => {
	const APP = `import { useState } from 'react'
import { Button, Card } from '@nexgile/ui'

export default function App() {
  const [rows, setRows] = useState([{ id: 1, name: 'Ada' }])
  return (
    <Card title="People">
      <ul>{rows.map(row => <li key={row.id}>{row.name}</li>)}</ul>
      <Button onClick={() => setRows(rows.slice(1))}>Remove first</Button>
    </Card>
  )
}
`
	const appKinds = (tsx: string) => lintAppContract(tsx).map((finding) => finding.kind)

	it("finds nothing in an app that keeps the contract: no title, viewport or background of its own is asked for", () => {
		expect(lintAppContract(APP)).toEqual([])
	})

	it("refuses a dialog, naming the line of the app's own source", () => {
		const findings = lintAppContract(APP.replace("onClick={() => setRows(rows.slice(1))}", "onClick={() => { if (confirm('Remove?')) setRows(rows.slice(1)) }}"))
		expect(findings.map((finding) => finding.kind)).toEqual(["alert"])
		expect(findings[0]!.text).toContain("the app calls confirm() on line 9")
		expect(findings.every(isBlockingFinding)).toBe(true)
	})

	it("finds printing, the network, a hash path and an image from the network, as advice", () => {
		const tsx = APP.replace(
			"<ul>",
			`<img src="https://example.com/logo.png" alt="" /><a href="#/people">All</a><button onClick={() => window.print()}>Print</button><ul>`,
		).replace("useState([{ id: 1, name: 'Ada' }])", "useState([{ id: 1, name: 'Ada' }])\n  fetch('/api/people')")
		expect(appKinds(tsx).sort()).toEqual(["fetch", "hash", "print", "remote"])
		const remote = lintAppContract(tsx).find((finding) => finding.kind === "remote")!
		expect(remote.text).toContain('src="https://example.com/logo.png" on line 9')
		expect(lintAppContract(tsx).some(isBlockingFinding)).toBe(false)
	})

	it("reads a closing script tag in a string as text, not the end of the app", () => {
		expect(lintAppContract(`${APP}\nconst note = '</script>'\nalert('x')\n`).map((finding) => finding.kind)).toEqual(["alert"])
	})
})

describe("the UI kit's root", () => {
	// A real model's sign-in screen (DeepSeek, UI Designer): kit:ui.css and .ui-input, no class="ui"
	const kit = (body: string, extra = "") =>
		broken("<main>", `<link rel="stylesheet" href="kit:styles/botanical.css"><link rel="stylesheet" href="kit:ui.css">${body}<main><div class="ui-field"><input class="ui-input"></div><button class="ui-btn ui-btn--primary">Sign in</button>`) + extra

	it("finds a page that uses the kit's classes with no element of class ui", () => {
		expect(kinds(kit(""))).toEqual(["kitRoot"])
		expect(textOf(kit(""), "kitRoot")).toContain('(.ui-field; .ui-input; .ui-btn; and 1 more) but no element has class "ui"')
	})

	it("finds nothing once an element has class ui, a script adds it, or the page uses none of the kit's classes", () => {
		expect(kinds(kit('<div class="app ui">'))).toEqual([])
		expect(kinds(kit("", '<script>document.body.classList.add("ui")</script>'))).toEqual([])
		expect(kinds(broken("<main>", '<link rel="stylesheet" href="kit:ui.css"><main>'))).toEqual([])
	})
})
