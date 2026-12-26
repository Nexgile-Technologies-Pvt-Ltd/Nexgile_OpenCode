import type {
	AppState,
	AppStateKeys,
	ClickPassOptions,
	ClickPassResult,
	ColorLiteral,
	CutText,
	MeasuredText,
	MeasureOptions,
	RenderMeasure,
	Rgba,
	WideElement,
} from "@nexgile/shared/artifacts/render-check"

/** What the scripts below take and give, kept in `@nexgile/shared` so a host without DOM types can name them. */
export type { AppState, AppStateKeys, ClickPassOptions, ClickPassResult, MeasureOptions } from "@nexgile/shared/artifacts/render-check"

/**
 * What one render of the render check measures (`types.ts`), run INSIDE the
 * page (ART-20, #253; ported from the Nexgile Coding Agent's AR-4
 * `renderCheck/measure.ts`). Everything it uses is declared in its own body:
 * the function is sent to the page as its source text (`pageScript`), so it
 * can reach nothing of this module.
 *
 *  - Overflow: the page's content width against its window's, as a viewport
 *    screenshot's "Wider than the screen" line measures it (`sideways.ts`),
 *    with the outermost elements that reach past the right edge and are not
 *    inside a box of their own that scrolls or clips (a table in an
 *    `overflow-x: auto` box is how a wide table should be).
 *  - Cut-off text: a box that hides what does not fit (`overflow: hidden` or
 *    `clip`, an ellipsis, a line clamp) with a line of its text outside it.
 *    A box under 4 px either way is the visually hidden pattern, not a cut.
 *  - Spilled text (`spilled`): text of an SVG drawing that runs out of the
 *    `<rect>` it sits in, to the left or the right, or past the edge of a
 *    drawing that hides what goes past it. SVG text never wraps, so a label too
 *    long for its box lies over the next one. The box is the smallest visible
 *    rectangle around the text's middle.
 *  - Colors: each visible element's own text, with the color it is drawn in
 *    and what it is drawn on, composited down to the page's canvas; unknown
 *    (null) under a gradient or an image. Every color goes through a 1 px
 *    canvas, so `oklch()`, `color-mix()` and named colors read as sRGB.
 *  - Colors outside the tokens (`literals`): every color written in place in
 *    a property that is not a custom property, in the style sheets, inline
 *    styles and SVG paint attributes. A custom property (`--accent: #c2410c`)
 *    is a token wherever it is defined.
 */
export const MEASURE_RENDER = function measureRender(options: MeasureOptions): RenderMeasure {
	const doc = document
	const root = doc.documentElement
	const body = doc.body
	const all: Element[] = body ? Array.from(body.getElementsByTagName("*")).slice(0, options.maxElements) : []
	const SLACK = 1
	/** A glyph's own side bearing, and a font a little wider than the author's. */
	const SPILL_SLACK = 2

	const canvas = doc.createElement("canvas")
	canvas.width = 1
	canvas.height = 1
	const paint = canvas.getContext("2d", { willReadFrequently: true })
	const parsed = new Map<string, Rgba | null>()

	const rgba = (value: string | null | undefined): Rgba | null => {
		if (!value) {
			return null
		}

		const known = parsed.get(value)

		if (known !== undefined) {
			return known
		}

		let result: Rgba | null = null
		const plain = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(
			value.trim(),
		)

		if (plain) {
			const alpha =
				plain[4] === undefined ? 1 : plain[4].endsWith("%") ? parseFloat(plain[4]) / 100 : parseFloat(plain[4])
			result = [Number(plain[1]), Number(plain[2]), Number(plain[3]), alpha]
		} else if (paint) {
			paint.clearRect(0, 0, 1, 1)
			paint.fillStyle = "rgba(0, 0, 0, 0)"
			paint.fillStyle = value
			paint.fillRect(0, 0, 1, 1)
			const data = paint.getImageData(0, 0, 1, 1).data
			result = [data[0]!, data[1]!, data[2]!, data[3]! / 255]
		}

		parsed.set(value, result)
		return result
	}

	const label = (element: Element): string => {
		const tag = element.tagName.toLowerCase()

		if (element.id) {
			return `${tag}#${element.id}`
		}

		const first = typeof element.className === "string" ? element.className.trim().split(/\s+/)[0] : ""
		return first ? `${tag}.${first}` : tag
	}

	const excerpt = (text: string, max: number): string => {
		const flat = text.replace(/\s+/g, " ").trim()
		return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
	}

	const visible = (element: Element): boolean => {
		const check = (element as Element & { checkVisibility?: (options: object) => boolean }).checkVisibility

		if (typeof check === "function" && !check.call(element, { opacityProperty: true, visibilityProperty: true })) {
			return false
		}

		const rect = element.getBoundingClientRect()
		return rect.width >= 1 && rect.height >= 1
	}

	// ---------------------------------------------------------- empty render

	// What the page paints: visible text, or a picture, a drawing or a canvas of some size.
	let painted = 0

	for (let index = 0; index < all.length && painted < 1; index++) {
		const element = all[index]!
		const tag = element.tagName.toLowerCase()
		const drawn = tag === "img" || tag === "svg" || tag === "canvas" || tag === "video" || tag === "picture"
		let own = ""

		if (!drawn) {
			for (const child of Array.from(element.childNodes)) {
				if (child.nodeType === 3) {
					own += child.textContent ?? ""
				}
			}
		}

		if ((drawn || /\S/.test(own)) && visible(element)) {
			painted++
		}
	}

	const skipped = (element: Element): boolean =>
		element.closest("svg, script, style, noscript, template, title, select, option, head") !== null

	// ------------------------------------------------------------ overflow

	const clips = (element: Element | null) => {
		if (!element) {
			return false
		}

		const overflow = getComputedStyle(element).overflowX
		return overflow === "hidden" || overflow === "clip"
	}

	const content = Math.max(root.scrollWidth, body?.scrollWidth ?? 0)
	const view = root.clientWidth || window.innerWidth
	const wide: WideElement[] = []

	if (content > view + SLACK) {
		const past = new Set<Element>()

		for (const element of all) {
			const rect = element.getBoundingClientRect()

			if (rect.width <= 0 || rect.height <= 0 || rect.right <= view + SLACK) {
				continue
			}

			let contained = false

			for (let box = element.parentElement; box && box !== body && box !== root; box = box.parentElement) {
				const overflow = getComputedStyle(box).overflowX

				if (overflow !== "visible" && box.getBoundingClientRect().right <= view + SLACK) {
					contained = true
					break
				}
			}

			if (!contained) {
				past.add(element)
			}
		}

		for (const element of past) {
			if (element.parentElement && past.has(element.parentElement)) {
				continue
			}

			const rect = element.getBoundingClientRect()
			wide.push({ label: label(element), width: Math.round(rect.width), right: Math.round(rect.right) })
		}

		wide.sort((a, b) => b.right - a.right)
		wide.splice(5)
	}

	// --------------------------------------------------------- cut-off text

	const cut: CutText[] = []
	const claimed = new Set<Node>()
	const hides = (overflow: string) => overflow === "hidden" || overflow === "clip"

	for (let index = all.length - 1; index >= 0 && cut.length < 20; index--) {
		const element = all[index]!
		const style = getComputedStyle(element)
		const hidesX = hides(style.overflowX)
		const hidesY = hides(style.overflowY)

		if (!hidesX && !hidesY) {
			continue
		}

		if (
			!(hidesX && element.scrollWidth > element.clientWidth + SLACK) &&
			!(hidesY && element.scrollHeight > element.clientHeight + SLACK)
		) {
			continue
		}

		if (element.clientWidth < 4 || element.clientHeight < 4 || skipped(element) || !visible(element)) {
			continue
		}

		const rect = element.getBoundingClientRect()
		const left = rect.left + element.clientLeft
		const top = rect.top + element.clientTop
		const right = left + element.clientWidth
		const bottom = top + element.clientHeight
		const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT)
		const range = doc.createRange()
		let isCut = false
		let looked = 0

		for (let node = walker.nextNode(); node && looked < 200; node = walker.nextNode()) {
			if (claimed.has(node) || !/\S/.test(node.textContent ?? "")) {
				continue
			}

			looked++
			range.selectNodeContents(node)

			for (const line of Array.from(range.getClientRects())) {
				if (line.width <= 0 && line.height <= 0) {
					continue
				}

				if (
					(hidesX && (line.right > right + SLACK || line.left < left - SLACK)) ||
					(hidesY && (line.bottom > bottom + SLACK || line.top < top - SLACK))
				) {
					isCut = true
					break
				}
			}

			if (isCut) {
				break
			}
		}

		if (!isCut) {
			continue
		}

		const inside = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT)

		for (let node = inside.nextNode(); node; node = inside.nextNode()) {
			claimed.add(node)
		}

		cut.push({ label: label(element), text: excerpt(element.textContent ?? "", 60) })
	}

	// ---------------------------------------------- text out of its box in a drawing

	const spilled: CutText[] = []

	for (const drawing of all) {
		if (drawing.tagName.toLowerCase() !== "svg" || drawing.parentElement?.closest("svg") || !visible(drawing)) {
			continue
		}

		const edge = drawing.getBoundingClientRect()
		const edgeHides = hides(getComputedStyle(drawing).overflowX)
		const boxes = Array.from(drawing.querySelectorAll("rect"))
			.slice(0, 400)
			.filter((box) => {
				const style = getComputedStyle(box)
				return visible(box) && ((rgba(style.fill)?.[3] ?? 1) > 0 || (rgba(style.stroke)?.[3] ?? 0) > 0)
			})
			.map((box) => box.getBoundingClientRect())
			.sort((a, b) => a.width * a.height - b.width * b.height)

		for (const element of Array.from(drawing.querySelectorAll("text")).slice(0, 400)) {
			if (spilled.length >= 12) {
				break
			}

			if (!/\S/.test(element.textContent ?? "") || !visible(element)) {
				continue
			}

			const rect = element.getBoundingClientRect()
			const x = (rect.left + rect.right) / 2
			const y = (rect.top + rect.bottom) / 2
			const box = boxes.find((one) => one.left <= x && one.right >= x && one.top <= y && one.bottom >= y)
			const outOf = (one: DOMRect) => rect.left < one.left - SPILL_SLACK || rect.right > one.right + SPILL_SLACK

			if ((box && outOf(box)) || (edgeHides && outOf(edge))) {
				spilled.push({ label: label(element), text: excerpt(element.textContent ?? "", 60) })
			}
		}
	}

	// --------------------------------------------------------------- colors

	const scheme = getComputedStyle(root).colorScheme || "normal"
	const darkCanvas =
		/\bdark\b/.test(scheme) && (!/\blight\b/.test(scheme) || matchMedia("(prefers-color-scheme: dark)").matches)
	const page: [number, number, number] = darkCanvas ? [18, 18, 18] : [255, 255, 255]

	const over = (top: Rgba, bottom: [number, number, number]): [number, number, number] => {
		const alpha = top[3]
		return [
			top[0] * alpha + bottom[0] * (1 - alpha),
			top[1] * alpha + bottom[1] * (1 - alpha),
			top[2] * alpha + bottom[2] * (1 - alpha),
		]
	}

	const backgroundOf = (element: Element): [number, number, number] | null => {
		const layers: Rgba[] = []

		for (let node: Element | null = element; node; node = node.parentElement) {
			const style = getComputedStyle(node)

			if (style.backgroundImage && style.backgroundImage !== "none") {
				return null
			}

			const color = rgba(style.backgroundColor)

			if (color && color[3] > 0) {
				layers.push(color)

				if (color[3] >= 1) {
					break
				}
			}
		}

		let result = page

		for (let index = layers.length - 1; index >= 0; index--) {
			result = over(layers[index]!, result)
		}

		return [Math.round(result[0]), Math.round(result[1]), Math.round(result[2])]
	}

	const texts: MeasuredText[] = []

	for (let index = 0; index < all.length && texts.length < 1500; index++) {
		const element = all[index]!
		let own = ""

		for (const child of Array.from(element.childNodes)) {
			if (child.nodeType === 3) {
				own += child.textContent ?? ""
			}
		}

		if (!/\S/.test(own) || skipped(element) || !visible(element)) {
			continue
		}

		const rect = element.getBoundingClientRect()

		if (rect.width < 2 || rect.height < 2) {
			continue
		}

		if (element.closest(":disabled, [aria-disabled='true']")) {
			continue
		}

		const style = getComputedStyle(element)
		const fill = rgba(style.getPropertyValue("-webkit-text-fill-color")) ?? rgba(style.color)

		if (!fill || fill[3] <= 0) {
			continue
		}

		const size = parseFloat(style.fontSize) || 16
		const weight = parseInt(style.fontWeight, 10) || 400

		texts.push({
			key: index,
			label: label(element),
			text: excerpt(own, 40),
			color: fill,
			background: backgroundOf(element),
			large: size >= 24 || (size >= 18.66 && weight >= 700),
			size: Math.round(size),
		})
	}

	// ------------------------------------------- colors outside the tokens

	const literals: ColorLiteral[] = []

	if (options.literals) {
		const named =
			"aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
		const literal = new RegExp(
			`#[0-9a-f]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\(|(?:^|[\\s,(])(?:${named.split(" ").join("|")})(?=$|[\\s,)])`,
			"i",
		)
		const paints =
			/color|shadow|^background|^border|^outline|^fill$|^stroke$|^filter$|^text-decoration|^column-rule/
		const seen = new Set<string>()
		const notThePages = (element: Element): boolean =>
			!!options.skipWithin && element.closest(options.skipWithin) !== null

		const look = (where: string, style: CSSStyleDeclaration) => {
			for (let index = 0; index < style.length && literals.length < 200; index++) {
				const property = style[index]!

				if (property.startsWith("--") || !paints.test(property)) {
					continue
				}

				const value = style.getPropertyValue(property).trim()

				if (!value || !literal.test(value)) {
					continue
				}

				const name = property.replace(
					/-(?:top|right|bottom|left|block-start|block-end|inline-start|inline-end)(?=-|$)/g,
					"",
				)
				const key = `${where}\u0000${name}\u0000${value}`

				if (!seen.has(key)) {
					seen.add(key)
					literals.push({ where, property: name, value })
				}
			}
		}

		const walk = (rules: CSSRuleList | undefined) => {
			for (const rule of Array.from(rules ?? [])) {
				const styled = rule as CSSRule & {
					style?: CSSStyleDeclaration
					selectorText?: string
					keyText?: string
				}

				if (styled.style) {
					look(styled.selectorText ?? styled.keyText ?? "@rule", styled.style)
				}

				const nested = (rule as CSSRule & { cssRules?: CSSRuleList }).cssRules

				if (nested) {
					walk(nested)
				}
			}
		}

		for (const sheet of Array.from(doc.styleSheets)) {
			const owner = sheet.ownerNode as Element | null

			if (
				owner &&
				typeof owner.matches === "function" &&
				((options.skipStyles && owner.matches(options.skipStyles)) || notThePages(owner))
			) {
				continue
			}

			try {
				walk(sheet.cssRules)
			} catch {
				// A sheet the page may not read was never loaded under the policy.
			}
		}

		for (const element of Array.from(doc.querySelectorAll("[style]"))) {
			const style = (element as HTMLElement).style

			if (style && !notThePages(element)) {
				look(`${label(element)} (inline style)`, style)
			}
		}

		const plainPaint = /^(?:none|currentcolor|transparent|inherit|initial|unset|context-fill|context-stroke)$/i

		for (const element of Array.from(
			doc.querySelectorAll("svg [fill], svg [stroke], svg [stop-color], svg[fill], svg[stroke]"),
		)) {
			if (notThePages(element)) {
				continue
			}

			for (const property of ["fill", "stroke", "stop-color"]) {
				const value = element.getAttribute(property)?.trim()

				if (value && !plainPaint.test(value) && !/^(?:url|var)\(/i.test(value) && literals.length < 200) {
					const key = `svg\u0000${property}\u0000${value}`

					if (!seen.has(key)) {
						seen.add(key)
						literals.push({ where: `${label(element)} (SVG attribute)`, property, value })
					}
				}
			}
		}
	}

	// ------------------------------------------------------------- design (ART-57)

	// What makes a page look unfinished rather than broken: the browser's own font, no type scale,
	// no surface, no accent colour, lines too long to read, cards that touch.
	let fontChosen = false
	const visitRules = (rules: CSSRuleList): void => {
		for (const rule of Array.from(rules)) {
			if (fontChosen) {
				return
			}

			const styled = rule as CSSRule & { style?: CSSStyleDeclaration; selectorText?: string; cssRules?: CSSRuleList }

			// A style rule only: an @font-face rule names a family too, but sets nothing
			if (styled.selectorText !== undefined && styled.style && styled.style.getPropertyValue("font-family") !== "") {
				fontChosen = true
			} else if (styled.cssRules) {
				visitRules(styled.cssRules)
			}
		}
	}

	for (const sheet of Array.from(doc.styleSheets)) {
		try {
			visitRules(sheet.cssRules)
		} catch {
			// A sheet that cannot be read is not the page's own
		}
	}

	for (const element of all) {
		if (fontChosen) {
			break
		}

		if ((element as HTMLElement).style?.fontFamily) {
			fontChosen = true
		}
	}

	const sizes = new Map<number, number>()
	let largest = 0
	let longest: { chars: number; label: string } | undefined
	const sample = "the quick brown fox jumps over the lazy dog"
	const rootStyle = getComputedStyle(root)
	const bodyStyle = body ? getComputedStyle(body) : rootStyle
	// A sheet the page may not read (another origin) can still have set the face: the body's own is decisive
	if (!fontChosen) {
		const first = bodyStyle.fontFamily.split(",")[0]?.replace(/["']/g, "").trim().toLowerCase() ?? ""
		fontChosen = !["", "times new roman", "times", "serif", "-webkit-standard"].includes(first)
	}

	const ground = over(rgba(bodyStyle.backgroundColor) ?? [0, 0, 0, 0], over(rgba(rootStyle.backgroundColor) ?? [0, 0, 0, 0], page))
	const differs = (color: Rgba | null): boolean =>
		!!color &&
		color[3] > 0.05 &&
		Math.abs(color[0] - ground[0]) + Math.abs(color[1] - ground[1]) + Math.abs(color[2] - ground[2]) > 12
	const chromatic = (color: Rgba | null): boolean => {
		if (!color || color[3] < 0.3) {
			return false
		}

		const r = color[0] / 255
		const g = color[1] / 255
		const b = color[2] / 255
		const max = Math.max(r, g, b)
		const min = Math.min(r, g, b)
		const light = (max + min) / 2

		if (max - min < 0.04) {
			return false
		}

		const saturation = light > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min)
		return saturation >= 0.25 && light > 0.12 && light < 0.92
	}
	let surfaces = 0
	let accent = false
	const boxes = new Set<Element>()
	const SIDES = ["Top", "Right", "Bottom", "Left"] as const

	for (const element of all) {
		if (element.closest("script, style, noscript, template, head, title") !== null || !visible(element)) {
			continue
		}

		const style = getComputedStyle(element)
		const tag = element.tagName.toLowerCase()
		const inSvg = element.closest("svg") !== null
		let own = ""

		for (const child of Array.from(element.childNodes)) {
			if (child.nodeType === 3) {
				own += child.textContent ?? ""
			}
		}

		own = own.replace(/\s+/g, " ").trim()

		if (!accent) {
			accent =
				chromatic(rgba(style.backgroundColor)) ||
				(own !== "" && chromatic(rgba(style.color))) ||
				(inSvg && (chromatic(rgba(style.fill)) || chromatic(rgba(style.stroke)))) ||
				SIDES.some((side) => parseFloat(style[`border${side}Width`]) > 0 && chromatic(rgba(style[`border${side}Color`])))
		}

		if (own && !inSvg) {
			const size = parseFloat(style.fontSize) || 16
			sizes.set(size, (sizes.get(size) ?? 0) + own.length)
			largest = Math.max(largest, size)

			if ((tag === "p" || tag === "li" || tag === "dd" || tag === "blockquote") && own.length > 160 && paint) {
				const rect = element.getBoundingClientRect()
				const lineHeight = parseFloat(style.lineHeight) || size * 1.2

				if (rect.height > lineHeight * 2.5) {
					paint.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`
					const average = paint.measureText(sample).width / sample.length
					const width = rect.width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
					const chars = average > 0 ? Math.round(width / average) : 0

					if (!longest || chars > longest.chars) {
						longest = { chars, label: label(element) }
					}
				}
			}
		}

		if (inSvg) {
			continue
		}

		const filled = differs(rgba(style.backgroundColor)) || (style.backgroundImage !== "none" && style.backgroundImage !== "")
		const shadow = style.boxShadow !== "none" && style.boxShadow !== ""
		const border = SIDES.some(
			(side) =>
				parseFloat(style[`border${side}Width`]) > 0 &&
				style[`border${side}Style`] !== "none" &&
				(rgba(style[`border${side}Color`])?.[3] ?? 0) > 0.05,
		)

		if (filled || shadow || border) {
			surfaces++
		}

		// A card: its own ground or a shadow, and rounded corners (square bands that meet are on purpose)
		if ((filled || shadow) && parseFloat(style.borderTopLeftRadius) > 0) {
			boxes.add(element)
		}
	}

	let bodySize = 16
	let most = -1

	for (const [size, count] of sizes) {
		if (count > most) {
			most = count
			bodySize = size
		}
	}

	const cramped: string[] = []

	for (const element of boxes) {
		const next = element.nextElementSibling

		if (!next || !boxes.has(next) || /^(button|a|span|td|th|tr|input|select|textarea|label|code|kbd|mark|img)$/.test(element.tagName.toLowerCase())) {
			continue
		}

		const a = element.getBoundingClientRect()
		const b = next.getBoundingClientRect()

		if (a.height < 40 || b.height < 40 || a.width < 80 || b.width < 80) {
			continue
		}

		const sameRow = Math.abs(a.top - b.top) < 4
		const gap = sameRow ? b.left - a.right : b.top - a.bottom

		if (gap > -1 && gap < 1) {
			cramped.push(`${label(element)} and ${label(next)}`)
		}
	}

	let textChars = 0

	for (const count of sizes.values()) {
		textChars += count
	}

	const design = {
		textChars,
		fontChosen,
		font: bodyStyle.fontFamily,
		bodySize,
		largest,
		surfaces,
		sections: Math.max(doc.querySelectorAll("section, article").length, doc.querySelectorAll("h2").length),
		accent,
		...(longest ? { longest } : {}),
		cramped: cramped.slice(0, 6),
	}

	return {
		content,
		view,
		clipped: clips(root) || clips(body),
		height: Math.max(root.scrollHeight, body?.scrollHeight ?? 0),
		wide,
		cut: cut.slice(0, 12),
		spilled,
		texts,
		literals,
		canvas: page,
		painted,
		design,
	}
}


/**
 * Runs in the page before each measure: every animation and transition that
 * ends is moved to its end, so a theme switch's color transition is measured
 * and pictured as it settles, not halfway; then the fonts and two frames.
 *
 * The kit's chart library (`kit:chart.js`, AR-8) animates with script, which
 * `getAnimations()` does not list: each of its charts is stopped and drawn
 * at once as its data ends it, so a picture shows a bar at its value, not a
 * frame of its way up from zero. Also before a page is
 * drawn.
 */
export const SETTLE_PAGE = async function settlePage(): Promise<void> {
	for (const animation of document.getAnimations?.() ?? []) {
		try {
			const end = animation.effect?.getComputedTiming().endTime

			if (typeof end === "number" && Number.isFinite(end)) {
				animation.finish()
			}
		} catch {
			// An animation that cannot finish is left as it is.
		}
	}

	type KitChart = { stop?: () => void; update?: (mode?: string) => void }
	const charts = (window as unknown as { Chart?: { instances?: Record<string, KitChart> } }).Chart?.instances

	for (const chart of Object.values(charts ?? {})) {
		try {
			chart.stop?.()
			chart.update?.("none")
		} catch {
			// A chart that cannot be redrawn is left as it is.
		}
	}

	try {
		await document.fonts?.ready
	} catch {
		// No font loading here: nothing to wait for.
	}

	await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}

/**
 * Reads an app's page (ART-73): the errors its entry kept, the advice its JSX wrapper kept, and
 * whether `#root` is empty (the app rendered nothing).
 */
export const READ_APP_STATE = function readAppState(keys: AppStateKeys): AppState {
	const page = window as unknown as Record<string, unknown>
	const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
	const phases = ["render", "error", "rejection"]
	const errors = listOf(page[keys.errors]).map((entry) => {
		const error = (entry ?? {}) as { message?: unknown; phase?: unknown }
		const phase = phases.includes(String(error.phase)) ? (String(error.phase) as AppState["errors"][number]["phase"]) : "error"
		return { message: String(error.message ?? entry), phase }
	})
	const root = document.getElementById("root")
	const warnings = listOf(page[keys.warnings]).map(String)
	// #339: content given to a prop no component takes (`<Section actions={<Button/>}>` before
	// Section had one) falls through to an element as an attribute, where React writes it out as
	// "[object Object]" and draws nothing. Nothing else reports it, so say which element and prop.
	const lost = new Set<string>()
	for (const element of Array.from(root?.querySelectorAll("*") ?? [])) {
		for (const attribute of Array.from(element.attributes)) {
			if (lost.size >= 10 || !attribute.value.includes("[object Object]")) continue
			const tag = element.tagName.toLowerCase()
			const near = (element.getAttribute("aria-label") || element.querySelector("h1, h2, h3, h4")?.textContent || element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40)
			lost.add(
				`A <${tag}>${near ? ` (near "${near}")` : ""} got "${attribute.name}" as an attribute holding React content, so that content is drawn nowhere. The component it was passed to takes no prop named "${attribute.name}": use a prop it has (see its props in @nexgile/ui) or put the content in its children.`,
			)
		}
	}
	return {
		errors,
		warnings: [...warnings, ...lost],
		rootEmpty: !!root && root.children.length === 0 && !(root.textContent ?? "").trim(),
	}
}

/**
 * The app's click pass (ART-73): every `button` the app shows at rest is clicked once, in order,
 * and each error the page reports after a click is put down to that button. Skipped: a button that
 * a click before took away, a disabled or hidden one, and one that would submit its form. Run once
 * in a fresh load; the click pass never draws a picture.
 */
export const CLICK_BUTTONS = async function clickButtons(options: ClickPassOptions): Promise<ClickPassResult> {
	const page = window as unknown as Record<string, unknown>
	const errors = (): Array<{ message?: unknown }> => {
		if (!Array.isArray(page[options.errors])) {
			page[options.errors] = []
		}

		return page[options.errors] as Array<{ message?: unknown }>
	}
	const scope = document.getElementById("root") ?? document.body
	const buttons = Array.from(scope.querySelectorAll("button"))
	const nameOf = (button: HTMLButtonElement, index: number) =>
		(button.getAttribute("aria-label") || button.textContent || button.getAttribute("title") || "")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 60) || `button ${index + 1}`
	const settle = () => new Promise<void>((resolve) => setTimeout(resolve, options.settleMs))
	const started = performance.now()
	const result: ClickPassResult = { clicked: 0, skipped: 0, failures: [] }

	for (let index = 0; index < buttons.length; index++) {
		const button = buttons[index]!

		if (result.clicked >= options.maxButtons || performance.now() - started > options.budgetMs) {
			result.skipped += buttons.length - index
			break
		}

		const submits = !!button.form && button.type === "submit"

		if (!button.isConnected || button.disabled || submits || button.getClientRects().length === 0) {
			result.skipped++
			continue
		}

		const name = nameOf(button, index)
		const before = errors().length

		try {
			button.click()
		} catch (error) {
			errors().push({ message: error instanceof Error ? error.message : String(error) })
		}

		result.clicked++
		await settle()

		for (const error of errors().slice(before)) {
			result.failures.push({ button: name, message: String(error?.message ?? error) })
		}
	}

	return result
}

/**
 * A function above as a script for the page: its source, called with `arg`
 * (JSON). `__name` is defined first, for a build that names functions with
 * it (esbuild's `keepNames`): the page has no such helper of its own.
 */
export function pageScript(fn: (...args: never[]) => unknown, arg?: unknown): string {
	const call = arg === undefined ? "" : JSON.stringify(arg)
	return `(() => { const __name = (target) => target; return (${fn.toString()})(${call}); })()`
}
