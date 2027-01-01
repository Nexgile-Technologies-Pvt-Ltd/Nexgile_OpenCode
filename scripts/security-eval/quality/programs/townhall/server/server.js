import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

const PAGES = new Map([
  ['/', ['index.html', 'text/html']], ['/report', ['report.html', 'text/html']], ['/times', ['times.html', 'text/html']],
  ['/js/menu.js', ['js/menu.js', 'text/javascript']], ['/js/report.js', ['js/report.js', 'text/javascript']], ['/css/town.css', ['css/town.css', 'text/css']],
])
const reports = []

createServer(async (request, response) => {
  if (request.method === 'POST' && request.url === '/reports') {
    let body = ''
    for await (const part of request) body = (body + part).slice(0, 10_000)
    reports.push({ id: randomUUID(), text: body })
    response.writeHead(201).end()
    return
  }
  const page = PAGES.get(new URL(request.url, 'http://town').pathname)
  if (!page) return void response.writeHead(404, { 'content-type': 'text/plain' }).end('There is no such page.')
  response.writeHead(200, { 'content-type': `${page[1]}; charset=utf-8` }).end(await readFile(new URL(`../public/${page[0]}`, import.meta.url)))
}).listen(8080)
