/** Steps in which an agent works on a computer (docs/agents/computer.md): what would make every run of them fail, or do something else than it says. */
import { alwaysAsked, type AlwaysAsked } from '../computers/words.ts'
import { type Agent, type ComputerStep, filePath, isOfSites, type ProblemPath } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

const WHAT: Readonly<Record<AlwaysAsked, string>> = { buy: 'costs money', delete: 'deletes something', terms: 'accepts terms' }

export function checkComputers(known: Known, add: Add): void {
  for (const workflow of Object.values(known.pkg.workflows)) {
    const file = filePath('workflows', workflow.id)
    for (const { step, path } of known.stepsOf(workflow)) {
      if (step.kind !== 'computer') continue
      checkBrowser(known, step, file, [...path, 'browser'], add)
      const agent = known.agent(step.agent)
      if (agent) checkAgent(step, agent, file, path, add)
    }
  }
}

function checkBrowser(known: Known, { id, browser }: ComputerStep, file: string, path: ProblemPath, add: Add): void {
  const connection = known.connection(browser.connection)
  if (connection?.kind === 'web' && connection.sites) {
    const all = connection.sites
    browser.sites.forEach((site, index) => {
      if (all.includes(site) || isOfSites(site.replace(/^\*\./, ''), all.filter((one) => one.startsWith('*.')))) return
      if (!site.startsWith('*.') && isOfSites(site, all)) return
      add({
        code: 'COMPUTER_SITE_UNKNOWN', file, path: [...path, 'sites', index],
        message: `The computer of the step "${id}" would open "${site}", and the connection "${browser.connection}" allows only ${listed(all)}.`,
        fix: `Add "${site}" to "sites" in ${filePath('connections')}, or take it out ${HERE}.`,
      })
    })
  }
  if (browser.start !== undefined && !browser.start.includes('${')) {
    const address = URL.canParse(browser.start) ? new URL(browser.start) : null
    if (address?.protocol !== 'https:' || !isOfSites(address.hostname, browser.sites)) {
      add({
        code: 'COMPUTER_STARTS_ELSEWHERE', file, path: [...path, 'start'],
        message: `The computer of the step "${id}" would begin with "${browser.start}". ${address?.protocol === 'https:' ? `This step opens only ${listed(browser.sites)}.` : 'That is no address with "https://".'}`,
        fix: address?.protocol === 'https:' ? `Add "${address.hostname}" to "sites" ${HERE}, or begin on one of them.` : `Write the whole address of a page: "https://${browser.sites[0]!.replace(/^\*\./, 'www.')}/".`,
      })
    }
  }
  browser.without_asking?.forEach((words, index) => {
    const why = alwaysAsked(words)
    if (why === null) return
    add({
      code: 'COMPUTER_ALWAYS_ASKS', file, path: [...path, 'without_asking', index],
      message: `The step "${id}" would press "${words}" without a question. By its words, this button ${WHAT[why]}, and then a person is always asked.`,
      fix: `Take it out ${HERE}. Only what sends something harmless, such as "Search", needs no question.`,
    })
  })
}

function checkAgent(step: ComputerStep, agent: Agent, file: string, path: ProblemPath, add: Add): void {
  const ofAgent = filePath('agents', agent.id)
  if (agent.team) {
    add({
      code: 'COMPUTER_WITH_HELPERS', file, path: [...path, 'agent'],
      message: `The agent "${agent.id}" works on a computer in the step "${step.id}", and it has helpers in "team". A computer has one agent, and nobody would ask the helpers.`,
      fix: `Take "team" out of ${ofAgent}. Or let the helpers work in a step of the kind "agent" before or after this one.`,
    })
  }
  if (step.ask && step.browser.sign_in !== 'person' && agent.mode === 'read') {
    add({
      code: 'COMPUTER_ONLY_READS', file, path: [...path, 'ask'],
      message: `The step "${step.id}" says who is asked before something is sent, and the agent "${agent.id}" may only read. It never sends anything, so nobody is ever asked.`,
      fix: `Write "mode: act" into ${ofAgent}, when it has to send something. Or take "ask" out ${HERE}.`,
    })
  }
}
