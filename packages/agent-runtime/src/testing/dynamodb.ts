/**
 * The DynamoDB that AWS gives for a developer's machine, for tests: the one of `TEST_DYNAMODB_URL` (`http://127.0.0.1:8000`), or a container that this file
 * starts and stops. It takes every signature and knows no rights, so a test puts the made-up one before it for both (infra/dev/fake-warehouses/dynamodb.ts).
 * https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html. It needs Docker, so only files that end in `.container.ts` use it.
 */
const IMAGE = process.env.TEST_DYNAMODB_IMAGE ?? 'amazon/dynamodb-local:3.3.2'
const STARTED_WITHIN_MS = 60_000

export async function startDynamoOfAws(): Promise<{ behind: string; stop(): Promise<void> }> {
  const given = process.env.TEST_DYNAMODB_URL
  if (given) return { behind: given, stop: () => Promise.resolve() }
  const id = docker('run', '-d', '--rm', '-p', '127.0.0.1::8000', IMAGE, '-jar', 'DynamoDBLocal.jar', '-inMemory', '-sharedDb')
  const stop = () => Promise.resolve(void docker('stop', '--time', '1', id))
  const behind = `http://${docker('port', id, '8000').split('\n')[0]!}`
  for (const end = Date.now() + STARTED_WITHIN_MS; ; await Bun.sleep(200)) {
    // it answers 400 to a question without a signature
    if (await fetch(behind).then(() => true, () => false)) return { behind, stop }
    if (Date.now() < end) continue
    await stop()
    throw new Error(`The DynamoDB did not start within ${STARTED_WITHIN_MS / 1000} seconds.`)
  }
}

function docker(...args: string[]): string {
  const { success, stdout, stderr } = Bun.spawnSync(['docker', ...args])
  if (!success) throw new Error(`docker ${args[0]} did not work: ${stderr.toString().trim()}`)
  return stdout.toString().trim()
}
