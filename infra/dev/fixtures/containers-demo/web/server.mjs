// The page of the parcels: a list, and a form that adds one
import { createServer } from 'node:http'
import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
await pool.query('CREATE TABLE IF NOT EXISTS parcels (code text PRIMARY KEY, town text NOT NULL)')

const safe = text => text.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`)

async function answer(request, response) {
  if (request.method === 'POST') {
    let body = ''
    for await (const part of request) body += part
    const form = new URLSearchParams(body)
    await pool.query('INSERT INTO parcels VALUES ($1, $2) ON CONFLICT (code) DO UPDATE SET town = excluded.town', [form.get('code') ?? '', form.get('town') ?? ''])
    return response.writeHead(303, { location: './' }).end()
  }
  const { rows } = await pool.query('SELECT code, town FROM parcels ORDER BY code')
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Parcels</title><h1>Parcels</h1>
<ul>${rows.map(({ code, town }) => `<li>${safe(code)} to ${safe(town)}</li>`).join('') || '<li>None yet</li>'}</ul>
<form method="post"><label>Code <input name="code" required></label> <label>Town <input name="town" required></label> <button>Add</button></form>`)
}

createServer((request, response) => {
  answer(request, response).catch(error => response.writeHead(500).end(error.message))
}).listen(8080, () => console.log('The page is at port 8080'))
