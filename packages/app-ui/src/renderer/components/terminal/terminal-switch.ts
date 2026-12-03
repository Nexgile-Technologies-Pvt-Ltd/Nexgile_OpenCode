/**
 * OPS-16's terminal switch (`cloud.terminal`, WEB-08). While it is off the runner stops the workspace's terminals
 * (RUN-07); once it is on again the terminal comes back by itself, without a reload: a terminal the page finds stopped
 * after the page saw the switch off starts again, once, whether or not its panel was open meanwhile. A terminal found
 * running settles it, so one the person ends later stays ended as usual ("Press Enter to restart").
 *
 * `noteTerminalSwitchedOff` is called when the page sees the switch off (the flags, or the gateway's
 * `FEATURE_DISABLED`); TerminalPanel asks `resumeAfterSwitch` when it attaches to a stopped terminal.
 */
let generation = 0
const settled = new Map<string, number>()

/** The page saw the terminal switched off (each time it turns off). */
export function noteTerminalSwitchedOff(): void {
  generation += 1
}

/** The terminal is running: the switch's last turn off has nothing more to bring back for it. */
export function settleTerminalSwitch(terminalId: string): void {
  if (generation > 0) settled.set(terminalId, generation)
}

/** Whether a stopped terminal should start again because the switch stopped it (true once per turn off). */
export function resumeAfterSwitch(terminalId: string): boolean {
  if (generation === 0 || settled.get(terminalId) === generation) return false
  settled.set(terminalId, generation)
  return true
}

/** Only for tests: as on a fresh page. */
export function resetTerminalSwitchForTests(): void {
  generation = 0
  settled.clear()
}
