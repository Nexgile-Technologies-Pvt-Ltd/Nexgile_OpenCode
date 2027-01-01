/**
 * Runs a command in a made-up terminal for a test that is no Bun program (the browser tests): what the command writes comes out here, and what
 * comes in is typed. `bun in-a-terminal.ts <columns> <rows> <command> [words…]`
 */
const [columns = '100', rows = '30', ...command] = process.argv.slice(2)

const child = Bun.spawn(command, { terminal: { cols: Number(columns), rows: Number(rows), data: (_terminal, data) => { process.stdout.write(data) } } })
process.stdin.on('data', (data: Buffer) => { if (!child.terminal?.closed) child.terminal?.write(data) })
process.on('SIGTERM', () => { child.kill('SIGHUP') })
process.exit(await child.exited)
