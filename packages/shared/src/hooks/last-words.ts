/**
 * The end of what a failed program wrote, as the reason that a person and the agent read. A stack trace stands behind
 * its error in Node.js, Java and .NET, so the last lines of the output named places inside the runtime and not what is
 * wrong ("require is not defined in ES module scope"). The frames are left out; Python writes its error last anyway.
 */
const FRAME = /^\s+at \S|^\s*\.\.\. \d+ more\s*$|^Node\.js v\d/;

export function lastWords(output: string, lines = 5): string {
  const written = output.trim().split(/\r?\n/);
  const said = written.filter(line => line.trim() && !FRAME.test(line));
  return (said.length ? said : written).slice(-lines).join('\n');
}
