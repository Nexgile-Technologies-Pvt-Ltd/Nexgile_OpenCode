/**
 * Recorded workflow steps (issue #76): merging what the page reports into a clean list of steps,
 * describing each step in words, and writing the list as a skill (SKILL.md) the agent repeats
 * with its browser tool.
 */

import { withheldValues } from './addresses'
import type { RecordedStep, RecordedTarget, SaveWorkflowRequest } from './types'

export const MAX_RECORDED_STEPS = 300

/** A page change this soon after a click or key press is that action's result, not a step. */
export const CAUSED_NAVIGATION_MS = 5_000

function sameTarget(a: RecordedTarget | undefined, b: RecordedTarget | undefined): boolean {
  if (!a || !b) return false
  return a.role === b.role && a.name === b.name && (a.selector ?? '') === (b.selector ?? '')
}

/** Adds one reported step to the list, or folds it into the last one. Returns the new list. */
export function mergeStep(steps: RecordedStep[], step: RecordedStep, options: { keepCausedNavigation?: boolean } = {}): RecordedStep[] {
  const last = steps.at(-1)
  if (step.type === 'navigate') {
    if (!/^https?:|^file:/i.test(step.url)) return steps
    // Following a click or Enter: the page change is part of that step. A test (BRW-09) keeps it,
    // marked, to check the page arrived there.
    // The answer to a page's question lets the page go on: where it goes then is the answer's result too.
    // "Leave this page?" is asked by the leaving itself, so there the step before the question says
    // whether the person acted on the page or typed an address (which stays a step of its own).
    const leaving = last?.type === 'dialog' && last.kind === 'beforeunload'
    const cause = leaving ? steps.at(-2) : last
    const acted = cause !== undefined && (cause.type === 'click' || cause.type === 'key' || cause.type === 'check' || cause.type === 'dialog')
    if (last && acted && step.at - last.at <= CAUSED_NAVIGATION_MS) {
      return options.keepCausedNavigation ? [...steps, { ...step, caused: true }] : steps
    }
    // A redirect after a page change a test kept: the page it ended on
    if (last?.type === 'navigate' && last.caused && step.at - last.at <= CAUSED_NAVIGATION_MS) return [...steps.slice(0, -1), { ...step, caused: true }]
    // Already there
    const lastUrl = [...steps].reverse().find((s): s is Extract<RecordedStep, { type: 'navigate' }> => s.type === 'navigate')?.url
    if (last?.type === 'navigate' && lastUrl === step.url) return steps
    if (last?.type === 'navigate' && step.at - last.at <= CAUSED_NAVIGATION_MS) return [...steps.slice(0, -1), step] // a redirect
  }
  // Typing in the same field again: keep the final value
  if (step.type === 'fill' && last?.type === 'fill' && sameTarget(last.target, step.target)) {
    return [...steps.slice(0, -1), step]
  }
  if (step.type === 'select' && last?.type === 'select' && sameTarget(last.target, step.target)) {
    return [...steps.slice(0, -1), step]
  }
  if (steps.length >= MAX_RECORDED_STEPS) return steps
  return [...steps, step]
}

function quote(text: string): string {
  return `"${text.replace(/\s+/g, ' ').trim().replace(/"/g, '\\"')}"`
}

function targetText(target: RecordedTarget): string {
  return target.name ? `the ${target.role} ${quote(target.name)}` : `the ${target.role}`
}

function selectorHint(target: RecordedTarget | undefined): string {
  return target?.selector ? ` (\`${target.selector.replace(/`/g, '')}\`)` : ''
}

/**
 * One step in words, the way the agent should repeat it. `hints: false` leaves out the selectors
 * (for showing the steps to the user).
 */
export function describeStep(step: RecordedStep, options: { hints?: boolean } = {}): string {
  const hint = options.hints === false ? () => '' : selectorHint
  switch (step.type) {
    case 'navigate': {
      const missing = step.withheld?.length ? withheldValues(step.withheld) : undefined
      if (step.caused) return `The page goes to ${step.url}${missing ? ` (recorded without ${missing})` : ''}`
      return `Go to ${step.url}${missing ? `. It was recorded without ${missing}: ask the user for a complete address` : ''}`
    }
    case 'click':
      return `Click ${targetText(step.target)}${hint(step.target)}`
    case 'fill':
      if (step.secret) return `Enter the password or code in ${targetText(step.target)}${hint(step.target)}. It was not recorded: ask the user for it, or skip this step if the site is already signed in`
      if (!step.value) return `Clear ${targetText(step.target)}${hint(step.target)}`
      return `Type ${quote(step.value)} in ${targetText(step.target)}${hint(step.target)}`
    case 'select':
      return `Choose ${quote(step.value)} in ${targetText(step.target)}${hint(step.target)}`
    case 'check':
      if (step.target.role === 'radio button') return `Choose ${targetText(step.target)}${hint(step.target)}`
      return `${step.checked ? 'Tick' : 'Untick'} ${targetText(step.target)}${hint(step.target)}`
    case 'key':
      return step.target ? `Press ${step.key} in ${targetText(step.target)}${hint(step.target)}` : `Press ${step.key}`
    case 'dialog':
      return describeDialogStep(step)
  }
}

/** The answer to a page's question in words: what the person pressed, and what they typed into a prompt. */
function describeDialogStep(step: Extract<RecordedStep, { type: 'dialog' }>): string {
  if (step.kind === 'beforeunload') return `Answer "Leave this page?" with ${step.accept ? 'Leave' : 'Stay'}`
  if (step.kind === 'alert') return 'Close the page\'s message with OK'
  if (step.kind === 'prompt' && step.accept) return step.value ? `Answer the page's question with ${quote(step.value)} and OK` : 'Answer the page\'s question with an empty text and OK'
  return `Answer the page's question with ${step.accept ? 'OK' : 'Cancel'}`
}

/** A folder name for the skill: lowercase words joined by dashes, unique among `taken`. */
export function workflowSlug(name: string, taken: Set<string> = new Set()): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '') || 'recorded-workflow'
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
  }
}

function startHost(steps: RecordedStep[]): string | null {
  const first = steps.find((s): s is Extract<RecordedStep, { type: 'navigate' }> => s.type === 'navigate')
  if (!first) return null
  try { return new URL(first.url).host || null } catch { return null }
}

/** The SKILL.md the agent reads when the workflow is mentioned in chat. */
export function buildWorkflowSkill(request: SaveWorkflowRequest, recordedAt: Date = new Date()): string {
  const name = request.name.replace(/\s+/g, ' ').trim()
  const userDescription = request.description?.replace(/\s+/g, ' ').trim() ?? ''
  const host = startHost(request.steps)
  const summary = userDescription
    || `Repeats a browser workflow recorded${host ? ` on ${host}` : ''} (${request.steps.length} step${request.steps.length === 1 ? '' : 's'}).`
  const steps = request.steps.map((step, index) => `${index + 1}. ${describeStep(step)}`).join('\n')
  const lines = [
    '---',
    `name: ${JSON.stringify(name)}`,
    `description: ${JSON.stringify(summary)}`,
    'icon: "⏺️"',
    '---',
    '',
    `# ${name}`,
    '',
    `A workflow the user recorded in the browser on ${recordedAt.toISOString().slice(0, 10)}. Repeat it for them with the browser tool:`,
    '',
    '- Do the steps in order in the browser. Before each click, choice or typing, take a `snapshot` and find the element by the label given here; the selector in brackets is only a hint from the recording.',
    '- Check the page after each step. If the page looks a little different, adapt; if a step cannot be done, stop and tell the user which step and why.',
    '- The values are what the user typed while recording. If the user gives other values when they ask for this workflow, use theirs.',
    '- Ask the user before a step that buys, sends, posts or deletes something, unless they asked for exactly that.',
    '',
  ]
  if (userDescription) lines.push('## What it is for', '', userDescription, '')
  lines.push('## Steps', '', steps || '(No steps were recorded.)', '')
  return lines.join('\n')
}
