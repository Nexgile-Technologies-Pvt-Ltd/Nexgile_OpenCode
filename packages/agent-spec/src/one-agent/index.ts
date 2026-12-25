/**
 * One agent in the place of several (TMS-2): with all their tools and instructions, the same budget and the same actions. It runs the tests
 * of the package too, so that a release can say what the team is better at. docs/agents/templates.md is the guide.
 *
 *   const one = oneAgentOf(pkg)
 *   if (one.ok) await runTests(bench, one.package, { runs: 3 })
 *   else console.log(one.message) // "The team uses 130 tools, and one agent has at most 100."
 *
 * Pure: the same package gives the same agent. It is only for tests, and never becomes a release.
 */
export { agentsAtWork, teamsOf } from './at-work.ts'
export { type NotPossible, WHY_NOT, type WhyNot } from './impossible.ts'
export { oneAgentOf, type OneAgent } from './one-agent.ts'
