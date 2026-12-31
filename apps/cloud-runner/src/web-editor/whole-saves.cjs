/**
 * Loaded into VS Code's server before its own code (`front.mjs`): a file that is saved is never half there.
 *
 * VS Code empties a file and then writes it. A workspace that is killed in that moment, or a disk that is full, left an empty file and took the text that
 * was in it before (seen in 1 of 30 killed runs). Here a file that has something in it gets its new text beside itself, and that takes its place in one
 * step when it is whole. When it cannot be written, the old text stays and VS Code says why.
 *
 * VS Code also keeps what is typed and not saved yet in a file of its own, and takes it away some time after the save. A workspace that was killed in between
 * showed that older text again instead of the file, and then refused to save it (seen in 1 of 30 killed runs). Here it goes together with the save.
 *
 * It keeps out of everything else: a new or empty file, a link with several names, a file of somebody else, a folder that takes no new file, and whoever
 * opens a file to write behind its end. What a killed run left beside a file is noted in `NEXGILE_HALVES` and taken away at the next start.
 */
'use strict'
const fs = require('node:fs')
const { randomBytes } = require('node:crypto')
const { basename, dirname, join } = require('node:path')

/** Only of this process: the extensions and the terminals of VS Code do not need to know. */
const notes = process.env.NEXGILE_HALVES
delete process.env.NEXGILE_HALVES
/** Files that are being written: by their number, where they are and where they belong. What is written in place has no `half`. */
const halves = new Map()
/** What VS Code keeps of texts that were not saved, in the folder of the person: `Backups/<window>/<kind of address>/<name>`. */
const kept = notes ? join(dirname(notes), 'User', 'Backups') : ''

const { open, write, close } = fs

/** Takes away what a run before this one did not finish. A note names one file, and only one of ours is removed. */
function tidy() {
  let names = []
  try { names = fs.readdirSync(notes) } catch { return }
  for (const name of names) {
    const note = join(notes, name)
    try {
      const half = fs.readFileSync(note, 'utf8')
      if (/^\.[^/]*\.[0-9a-f]{12}\.half$/.test(basename(half)) && fs.lstatSync(half).isFile()) fs.unlinkSync(half)
    } catch { /* it is gone */ }
    try { fs.unlinkSync(note) } catch { /* so is this */ }
  }
}

/** Where the new text of `path` can be written first; null when it is written in place, as VS Code does it. */
function besides(path) {
  if (typeof path !== 'string') return null
  try {
    const real = fs.realpathSync.native(path)
    const now = fs.lstatSync(real)
    if (!now.isFile() || now.size === 0 || now.nlink > 1 || now.uid !== process.getuid()) return null
    fs.accessSync(real, fs.constants.W_OK)
    const id = randomBytes(6).toString('hex')
    // A name may have 255 bytes: a long one is shortened, whatever letters it has
    let name = basename(real)
    while (Buffer.byteLength(name) > 200) name = name.slice(0, -10)
    return { id, real, half: join(dirname(real), `.${name}.${id}.half`), mode: now.mode & 0o7777 }
  } catch {
    return null
  }
}

/** The first line of a kept text is its address and what the file was like: `vscode-remote://place/path%20of/file.txt {"mtime":…}`. */
function isAbout(path, file) {
  const fd = fs.openSync(file, 'r')
  try {
    const start = Buffer.alloc(16_384)
    const [address] = start.toString('utf8', 0, fs.readSync(fd, start, 0, start.length, 0)).split('\n', 1)[0].split(' ', 1)
    return decodeURIComponent(new URL(address).pathname) === path
  } finally { fs.closeSync(fd) }
}

/** `path` was saved: what was kept of it before that began is older than what is in the file now. What was kept since may be newer, and stays. */
function forget({ path, from }) {
  const inside = (folder) => { try { return fs.readdirSync(folder).map((name) => join(folder, name)) } catch { return [] } }
  for (const file of inside(kept).flatMap(inside).flatMap(inside)) {
    try {
      const now = fs.lstatSync(file)
      if (now.isFile() && now.mtimeMs < from && isAbout(path, file)) fs.unlinkSync(file)
    } catch { /* VS Code took it away itself, or it is about something else */ }
  }
}

if (notes) {
  fs.open = function openWhole(path, flags, ...rest) {
    const done = rest.at(-1)
    if (flags !== 'w' || typeof done !== 'function' || typeof path !== 'string') return open.call(fs, path, flags, ...rest)
    const from = Date.now()
    const inPlace = () => open.call(fs, path, flags, ...rest.slice(0, -1), (error, fd) => {
      if (!error && !path.startsWith(kept)) halves.set(fd, { path, from, isWhole: true })
      done(error, fd)
    })
    const place = besides(path)
    if (!place) return inPlace()
    const note = join(notes, place.id)
    try {
      fs.writeFileSync(note, place.half, { mode: 0o600 })
    } catch {
      return inPlace()
    }
    open.call(fs, place.half, 'wx', place.mode, (error, fd) => {
      if (error) {
        try { fs.unlinkSync(note) } catch { /* nothing to note */ }
        return inPlace()
      }
      try { fs.fchmodSync(fd, place.mode) } catch { /* it has what the folder gives */ }
      halves.set(fd, { ...place, note, path, from, isWhole: true })
      done(null, fd)
    })
  }

  /** A disk that is almost full takes a part of a text: the rest is asked for once more, so that the error is said and not only counted. */
  fs.write = function writeWhole(fd, buffer, offset, length, position, done) {
    const half = halves.get(fd)
    if (!half || typeof done !== 'function') return write.apply(fs, arguments)
    const from = offset ?? 0
    const most = length ?? buffer.byteLength - from
    const go = (written) => write.call(fs, fd, buffer, from + written, most - written, typeof position === 'number' ? position + written : null, (error, count) => {
      if (!error && count > 0 && written + count < most) return go(written + count)
      if (error || written + count < most) half.isWhole = false
      done(error, written + (count ?? 0), buffer)
    })
    go(0)
  }

  fs.close = function closeWhole(fd, done) {
    const half = halves.get(fd)
    if (!half) return close.call(fs, fd, done)
    halves.delete(fd)
    close.call(fs, fd, (error) => {
      let trouble = error
      if (half.half) {
        try {
          if (half.isWhole && !error) fs.renameSync(half.half, half.real)
          else fs.unlinkSync(half.half)
        } catch (reason) {
          trouble = trouble ?? reason
          try { fs.unlinkSync(half.half) } catch { /* it is gone */ }
        }
        try { fs.unlinkSync(half.note) } catch { /* so is this */ }
      }
      if (half.isWhole && !trouble) forget(half)
      done?.(trouble)
    })
  }

  try { fs.mkdirSync(notes, { recursive: true, mode: 0o700 }) } catch { /* then nothing can be noted, and files are written in place */ }
  tidy()
  require('node:module').syncBuiltinESMExports()
}
