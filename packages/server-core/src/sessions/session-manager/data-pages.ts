/**
 * ACR-6 (docs/cloud/data-questions.md, "No number of the agent's own"): a page, a document or a drawing that the agent makes in a chat about data goes by the same rule as its words. Nothing is written
 * while there is a number on it that nobody gave, and the agent hears which ones, so that it can ask for them. Of a page with a program the numbers of its lists are looked at, since a chart is drawn
 * from them, and not how wide something is or how long it waits.
 */
import { isAbsolute, resolve } from 'node:path'
import { notGivenInBlock } from '@nexgile/shared/databases/only-given'
import { givenTo, isWatched } from './data-words'
import type { ManagedSession } from './managed-session'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

const WRITES = /^(?:create|update|write)/
/** Fields that say which artifact, which version and how it looks in a list, and nothing that is on it. */
const NOT_ON_IT = new Set(['id', 'base', 'type', 'icon', 'language', 'slug', 'slide', 'old', 'unanswered', 'delete', 'prune', 'pruneSeries', 't'])
const MOST_NAMED = 8

/** What whoever looks at a page reads, line by line, and the lists of numbers in its program. */
export function readOnPage(page: string): string {
  if (!/<(?:!doctype|html|body|div|p|h[1-6]|table|span|script|svg|section|main|b|ul|li)\b/i.test(page)) return page
  const programs = [...page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(([, program = '']) => program)
  const lists = programs.flatMap((program) => [...program.matchAll(/\[\s*(-?\d[\d.]*(?:\s*,\s*-?\d[\d.]*)+)\s*,?\s*\]/g)].map(([, list = '']) => list.replace(/\s*,\s*/g, '\n')))
  // "{label: 'West', value: 4711}" draws a bar too
  const named = programs.flatMap((program) => [...program.matchAll(/["']?\b(?:value|y|amount|count|total|sum|turnover|revenue|n)["']?\s*:\s*["']?(-?\d[\d.,]*)/gi)].map(([, number = '']) => number))
  const text = page.replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1>/gi, (_, tag: string) => (tag.toLowerCase() === 'head' ? '' : '\n')).replace(/<\/?(?:p|div|li|tr|td|th|h[1-6]|br|table|section|main|ul|ol|header|footer|text|title|tspan|option|button|label)\b[^>]*>/gi, '\n')
    // a picture from somewhere else can show any number, and a drawing of the page is read by its texts
    .replace(/<\/?(?!img\b|iframe\b|object\b|embed\b|picture\b)[a-z][^<>]*>/gi, '')
  return [text, ...lists, ...named].join('\n')
}

async function textsOf(managed: ManagedSession, value: unknown, name = ''): Promise<string[]> {
  if (NOT_ON_IT.has(name)) return []
  if (typeof value === 'number') return [JSON.stringify(value)]
  if (typeof value === 'string') return name === 'src' ? [readOnPage(await readProjectFile(isAbsolute(value) ? value : resolve(managed.workingDirectory ?? managed.workspace.rootPath, value)).then((bytes) => bytes.toString('utf8'), () => ''))] : [readOnPage(value)]
  if (Array.isArray(value)) return (await Promise.all(value.map((one) => textsOf(managed, one, name)))).flat()
  if (typeof value !== 'object' || value === null) return []
  return (await Promise.all(Object.entries(value).map(([key, one]) => textsOf(managed, one, key)))).flat()
}

/** The tools that make pages and artifacts, for this chat. */
export function onlyGivenOnPages<Tools extends object>(managed: ManagedSession, tools: Tools): Tools {
  return Object.fromEntries(Object.entries(tools).map(([name, run]: [string, unknown]) => [name, typeof run !== 'function' || !WRITES.test(name) ? run : async (...args: unknown[]) => {
    if (isWatched(managed)) {
      // a text by itself is the id of the page
      const [given, texts] = [await givenTo(managed), await textsOf(managed, args.filter((one) => typeof one === 'object'))]
      const wrong = [...new Set(texts.flatMap((text) => notGivenInBlock(given, text)))]
      if (wrong.length > 0) throw new Error(`Nothing was written: no answer of this chat gave ${wrong.slice(0, MOST_NAMED).join(', ')}${wrong.length > MOST_NAMED ? ` and ${wrong.length - MOST_NAMED} more` : ''}. Ask for each number with data_ask, also for sums and shares, and write it as the answer has it. Leave out what no answer gives.`)
    }
    return (run as (...all: unknown[]) => unknown).apply(tools, args)
  }])) as Tools
}
