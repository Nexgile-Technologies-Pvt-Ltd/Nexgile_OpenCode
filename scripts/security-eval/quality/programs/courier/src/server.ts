import { createServer } from 'node:http'
import { handle } from './events/index.ts'
import { startJobs } from './jobs/index.ts'
import { byId } from './store.ts'

createServer(async (request, response) => {
  const [, first, second] = (request.url ?? '/').split('/')
  if (request.method === 'POST' && first === 'events' && second) {
    response.writeHead((await handle(second, request)) ? 202 : 404).end()
    return
  }
  const parcel = first === 'parcels' && second ? byId(second) : null
  response.writeHead(parcel ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(parcel))
}).listen(8080)

startJobs()
