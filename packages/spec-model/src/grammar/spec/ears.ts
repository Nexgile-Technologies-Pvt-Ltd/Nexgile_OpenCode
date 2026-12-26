import type { SpecCriterionKind } from "./schema.ts"
import { plainText } from "./lines.ts"
import { EARS_LANGUAGES, vagueWords, withoutCitations, withoutNames, type SpecLanguage, type TranslatedLanguage } from "../../ears-languages.ts"
import { readTranslatedEars, type EarsProblem } from "../../ears-translated.ts"

/**
 * EARS checks for one criterion (Mavin et al., "Easy Approach to Requirements
 * Syntax", RE'09). Both spellings pass:
 *
 * - Kiro's: `WHEN a user submits invalid data THE SYSTEM SHALL show errors`
 * - Mavin's: `When mute is selected, the laptop shall suppress all audio output`
 *
 * The generic form is "While <pre-condition>, when <trigger>, the <system>
 * shall <response>", and the clauses are always in that order. Unwanted
 * behaviour is "If <trigger>, then the <system> shall <response>".
 *
 * Bugfix items follow Kiro's forms: Current `WHEN … THEN THE SYSTEM <wrong
 * behaviour>` (no SHALL: it describes the defect), Expected `… SHALL …`,
 * Unchanged `… SHALL CONTINUE TO …`.
 *
 * LNG-3: a German or French criterion is read by `ears-translated.ts`, which the other linter
 * (`lintEarsRequirements`) uses too, and its findings have the same codes. There a comma is enough
 * before the main clause, so EARS003 (IF without THEN) is English only.
 */

export interface EarsFinding {
	code: "EARS001" | "EARS002" | "EARS003" | "EARS004" | "EARS005" | "EARS006" | "EARS007"
	message: string
}

/** Words that cannot be tested. `appropriate` and the rest are matched as whole words. */
export const EARS_VAGUE_TERMS = [
	"fast",
	"quickly",
	"user-friendly",
	"intuitive",
	"robust",
	"appropriate",
	"etc.",
	"and/or",
	"as needed",
] as const

/**
 * Each pattern with the text it cannot match without (lower case): `includes` on the lower-cased text first is the
 * same answer, and spares nine lookbehind patterns per criterion (SPC-08's checks lint every criterion on each edit).
 */
const VAGUE_PATTERNS: [string, string, RegExp][] = [
	["fast", "fast", /(?<![\w-])fast(?![\w-])/i],
	["quickly", "quickly", /(?<![\w-])quickly(?![\w-])/i],
	["user-friendly", "user-friendly", /(?<![\w-])user-friendly(?![\w-])/i],
	["intuitive", "intuitive", /(?<![\w-])intuitive(?:ly)?(?![\w-])/i],
	["robust", "robust", /(?<![\w-])robust(?:ly)?(?![\w-])/i],
	["appropriate", "appropriate", /(?<![\w-])appropriate(?:ly)?(?![\w-])/i],
	["etc.", "etc", /(?<![\w-])etc\b\.?/i],
	["and/or", "and/or", /(?<![\w-])and\/or(?![\w-])/i],
	["as needed", "as needed", /(?<![\w-])as needed(?![\w-])/i],
]

interface Word {
	lower: string
	/** Written in capitals, as Kiro writes its keywords. */
	upper: boolean
	/** Comes right after a comma or starts the sentence. */
	opensClause: boolean
	/** A comma, a full stop or the end follows it. */
	closes: boolean
}

/** English words, and each run of letters of another script: `THE 商城系统 SHALL 保存订单` names a system and a response. */
const WORDS = /[A-Za-z][A-Za-z'-]*|(?:(?!\p{Script=Latin})\p{L})+/gu

function wordsOf(text: string): Word[] {
	const words: Word[] = []
	let previousEnd = 0
	for (const match of text.matchAll(WORDS)) {
		const between = text.slice(previousEnd, match.index)
		words.push({
			lower: match[0].toLowerCase(),
			upper: match[0].length > 1 && match[0] === match[0].toUpperCase(),
			opensClause: words.length === 0 || /[,;:，；：]/.test(between),
			closes: /^\s*(?:[,;:.)，；：。）]|$)/.test(text.slice(match.index! + match[0].length)),
		})
		previousEnd = match.index! + match[0].length
	}
	return words
}

const CONDITIONS = new Set(["while", "when", "if"])
/**
 * "as if it did not exist" compares, "even when it is off" says that the condition changes nothing, and "until when the scope is
 * frozen" asks for a time: no clause opens.
 */
const NO_CLAUSE_AFTER = new Set(["as", "even", "until", "till", "since"])
/** "shows when the twin was retired" and "who retired it, and when" say what is shown: no clause opens either. */
const TELLS = /^(?:show|say|tell|state|note|record|log|name|display|remember|know|see)s?$/
/** "answers that a birth is late when it is registered after 365 days": what is said has clauses of its own. */
const SAYS = /^(?:show|say|tell|state|note|record|log|display|answer|reply|explain|warn|remind|inform|write|confirm)s?$/
const ASKS = new Set(["who", "what", "where", "why", "how", "which"])

/** Whether the word opens a clause of the criterion; it stands after the SHALL at `shall`. */
function opensCondition(words: readonly Word[], at: number, shall: number): boolean {
	const word = words[at]!
	if (!CONDITIONS.has(word.lower)) return false
	const before = words[at - 1]
	if (!before || NO_CLAUSE_AFTER.has(before.lower)) return false
	if (word.upper || word.lower === "while") return true
	if (word.closes || TELLS.test(before.lower)) return false
	const that = words.findIndex((w, i) => i > shall && w.lower === "that" && words.slice(Math.max(shall, i - 4), i).some((s) => SAYS.test(s.lower)))
	if (!word.opensClause && that !== -1 && that < at) return false
	return !((before.lower === "and" || before.lower === "or") && words.slice(0, at).some((w) => ASKS.has(w.lower)))
}

/** What the reader found in a German or French criterion, with its code. */
function translatedFinding(problem: EarsProblem, language: TranslatedLanguage): EarsFinding {
	const { keywords, patterns } = EARS_LANGUAGES[language]
	const shall = keywords.shall[0]!
	const form = patterns.event.template
	switch (problem.kind) {
		case "no_shall":
			return { code: "EARS001", message: `No ${shall}: write the requirement as ${form}.` }
		case "negation":
			return {
				code: "EARS001",
				message: `"${problem.word}" does not say what the system has to do: write ${shall} or ${keywords.shallNot}.`,
			}
		case "two_shalls":
			return {
				code: "EARS002",
				message: `${problem.count} times ${shall} in one criterion: split it so each criterion states one response.`,
			}
		case "order":
			return { code: "EARS004", message: `The form is ${form}, but ${problem.detail}.` }
	}
}

function lintTranslatedEars(raw: string, kind: SpecCriterionKind, language: TranslatedLanguage): EarsFinding[] {
	const findings: EarsFinding[] = []
	const { keywords } = EARS_LANGUAGES[language]
	// a current behaviour describes the defect, so it has no SHALL
	const reading = kind === "current" ? null : readTranslatedEars(raw, language)
	if (reading?.problem) findings.push(translatedFinding(reading.problem, language))
	const text = plainText(withoutNames(withoutCitations(raw)))
	const vague = vagueWords(text, language).map(({ word }) => word)
	if (vague.length) {
		findings.push({
			code: "EARS005",
			message: `Vague ${vague.length === 1 ? "term" : "terms"}: ${vague.join(", ")}. Say what can be measured or checked instead.`,
		})
	}
	if (kind === "unchanged" && reading?.statement && !CONTINUES[language].test(text)) {
		findings.push({
			code: "EARS006",
			message: `Unchanged behaviour should say ${keywords.continues}, so it reads as behaviour the fix must keep.`,
		})
	}
	return findings
}

/** How a German or French criterion says that something goes on as it is. */
const CONTINUES: Record<TranslatedLanguage, RegExp> = {
	de: /(?<!\p{L})weiter(?:hin)?(?!\p{L})/iu,
	fr: /(?<!\p{L})continu(?:er|e)(?!\p{L})/iu,
}

/** EARS findings for one criterion's text, in the language it is written in. */
export function lintEars(raw: string, kind: SpecCriterionKind, language: SpecLanguage = "en"): EarsFinding[] {
	if (language !== "en") return lintTranslatedEars(raw, kind, language)
	const findings: EarsFinding[] = []
	const text = plainText(withoutNames(withoutCitations(raw)))
	const words = wordsOf(text)
	const indexes = (word: string) => words.flatMap((w, i) => (w.lower === word ? [i] : []))
	const shalls = indexes("shall")
	const firstShall = shalls[0] ?? -1
	const isCurrent = kind === "current"

	if (!isCurrent && shalls.length === 0) {
		findings.push({
			code: "EARS001",
			message:
				kind === "unchanged"
					? "Unchanged behaviour needs SHALL CONTINUE TO: WHEN <condition> THEN THE SYSTEM SHALL CONTINUE TO <existing behaviour>."
					: "No SHALL: write the requirement as <condition> THE SYSTEM SHALL <response>.",
		})
	}
	if (shalls.length > 1) {
		findings.push({
			code: "EARS002",
			message: `${shalls.length} SHALLs in one criterion: split it so each criterion states one response.`,
		})
	}

	// IF opens an unwanted-behaviour clause: at the start, after a comma, or in capitals.
	const ifIndex = words.findIndex((w) => w.lower === "if" && (w.opensClause || w.upper))
	if (ifIndex !== -1 && (firstShall === -1 || ifIndex < firstShall)) {
		const thenAfter = words.some((w, i) => i > ifIndex && w.lower === "then")
		if (!thenAfter) {
			findings.push({
				code: "EARS003",
				message: "IF without THEN: write IF <trigger> THEN THE SYSTEM SHALL <response>.",
			})
		}
	}

	if (!isCurrent && firstShall !== -1) {
		const problems: string[] = []
		const conditionAfter = words.find((_, i) => i > firstShall && opensCondition(words, i, firstShall))
		if (conditionAfter) problems.push(`the ${conditionAfter.lower.toUpperCase()} clause comes after SHALL`)
		const triggerIndex = words.findIndex((w) => w.lower === "when" || w.lower === "if")
		// "WHEN a customer enters the code while paying": beside a trigger in capitals, "while" in the middle of it is a plain word
		const trigger = words[triggerIndex]
		const whileIndex = words.findIndex((w) => w.lower === "while" && (w.upper || w.opensClause || !trigger?.upper))
		if (whileIndex !== -1 && triggerIndex !== -1 && triggerIndex < whileIndex && whileIndex < firstShall) {
			problems.push("WHILE comes after WHEN/IF")
		}
		const before = words[firstShall - 1]
		if (!before || ["then", "when", "if", "while", "where"].includes(before.lower)) {
			problems.push("nothing names the system before SHALL")
		}
		if (firstShall === words.length - 1) problems.push("no response after SHALL")
		if (problems.length) {
			findings.push({
				code: "EARS004",
				message: `Clause order is While → When/If → the system → SHALL → response, but ${problems.join(" and ")}.`,
			})
		}
	}

	const lower = text.toLowerCase()
	const vague = VAGUE_PATTERNS.filter(([, needle, pattern]) => lower.includes(needle) && pattern.test(text)).map(([term]) => term)
	if (vague.length) {
		findings.push({
			code: "EARS005",
			message: `Vague ${vague.length === 1 ? "term" : "terms"}: ${vague.join(", ")}. Say what can be measured or checked instead.`,
		})
	}

	if (kind === "unchanged" && shalls.length > 0 && !/\bshall\s+continue\s+to\b/i.test(text)) {
		findings.push({
			code: "EARS006",
			message:
				"Unchanged behaviour should say SHALL CONTINUE TO, so it reads as behaviour the fix must keep: WHEN <condition> THEN THE SYSTEM SHALL CONTINUE TO <existing behaviour>.",
		})
	}
	return findings
}
