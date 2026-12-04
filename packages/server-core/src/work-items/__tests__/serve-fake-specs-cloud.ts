/** Serves the fake Nexgile Cloud (`fake-specs-cloud.ts`) on 127.0.0.1 with `Bun.serve`, for the unit tests. */
import { FakeSpecsCloud } from './fake-specs-cloud'

export function serveFakeSpecsCloud(cloud = new FakeSpecsCloud()): { cloud: FakeSpecsCloud; address: string; stop: () => void } {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: request => cloud.handle(request) })
  cloud.address = `http://127.0.0.1:${server.port}`
  return { cloud, address: cloud.address, stop: () => server.stop(true) }
}
