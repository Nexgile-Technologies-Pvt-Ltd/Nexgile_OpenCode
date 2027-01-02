// What a visitor writes about an app behind a preview address (SHW-2): the card at the corner of the app's page, in a frame of an address of its own.
// The app cannot read here, press here or send in the visitor's name. What the page tells, the place and a picture, is shown before it is sent.
(() => {
  'use strict'
  const { preview, most, bytes, words: texts } = JSON.parse(document.documentElement.dataset.nexgile)
  const here = location.origin
  const [token, isRenewal] = [location.hash.slice(1).split('&')[0], location.hash.endsWith('&renew=1')]
  history.replaceState(null, '', location.pathname)

  // A second frame that only fetched a new sign-in for the card beside it: other addresses do not get it
  if (isRenewal) {
    for (let i = 0; i < parent.length; i++) parent[i].postMessage({ nexgile: 'token', token }, here)
    parent.postMessage({ nexgile: 'done' }, preview.origin)
    return
  }

  const by = (id) => document.getElementById(id)
  const form = by('form')
  const text = by('text')
  const said = by('said')
  const send = by('send')
  const withPicture = by('with-picture')
  const shot = by('shot')
  const tell = (what, more = {}) => parent.postMessage({ nexgile: what, ...more }, preview.origin)
  let pass = token
  let place = null
  let picture = null
  let id = crypto.randomUUID()
  let state = 'writing'

  const claims = (() => {
    try {
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))))
    } catch {
      return {}
    }
  })()
  by('who').textContent = claims.name ?? ''
  const isChat = claims.to === 'chat'
  const sendText = isChat ? texts.sendChat : texts.sendThread
  send.textContent = sendText

  const size = () => tell('height', { height: document.body.scrollHeight + 2 })
  new ResizeObserver(size).observe(document.body)

  function say(words, link) {
    said.replaceChildren(words, ...(link ? [' ', link] : []))
    said.hidden = words === ''
  }

  // ── the picture ──────────────────────────────────────────────────────────────

  async function draw({ svg, width, height }, rect) {
    const image = new Image()
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    await image.decode()
    for (const scale of [Math.min(2, Math.max(1, devicePixelRatio)), 1, 0.7, 0.45]) {
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
      const ink = canvas.getContext('2d')
      ink.scale(scale, scale)
      ink.drawImage(image, 0, 0, width, height)
      if (rect) {
        ink.strokeStyle = '#ffffff'
        ink.lineWidth = 6
        ink.strokeRect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6)
        ink.strokeStyle = '#d6117f'
        ink.lineWidth = 3
        ink.strokeRect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6)
      }
      const url = canvas.toDataURL('image/png')
      const base64 = url.slice(url.indexOf(',') + 1)
      if (base64.length * 3 / 4 <= bytes) return base64
    }
    return null
  }

  async function take(message) {
    place = message.place
    picture = null
    if (state !== 'writing') {
      // The last one arrived: this is a new one
      state = 'writing'
      id = crypto.randomUUID()
      text.value = ''
      say('')
    }
    form.classList.remove('sent')
    const words = place.text.length > 60 ? `${place.text.slice(0, 59)}\u2026` : place.text
    by('about').textContent = place.selector ? (words ? texts.about.replace('{{what}}', () => words) : texts.aboutElement.replace('{{tag}}', () => place.tag)) : texts.aboutWhole
    by('pictured').hidden = true
    shot.hidden = true
    text.focus()
    size()
    try {
      picture = message.picture ? await draw(message.picture, place.selector ? place.rect : null) : null
    } catch {
      picture = null
    }
    by('pictured').hidden = picture === null
    if (picture !== null) shot.src = `data:image/png;base64,${picture}`
    withPicture.checked = picture !== null
    shot.hidden = picture === null
    hint()
  }

  function hint() {
    by('hint').textContent = withPicture.checked && picture !== null ? texts.withPicture : texts.withPlace
  }

  // ── sending ──────────────────────────────────────────────────────────────────

  /** A new sign-in for the same visitor, or null when they are signed out. */
  const renew = () => new Promise((resolve) => {
    const come = (event) => {
      if (event.origin !== here || event.data?.nexgile !== 'token') return
      over(event.data.token)
    }
    const over = (next) => {
      clearTimeout(timer)
      removeEventListener('message', come)
      resolve(next)
    }
    const timer = setTimeout(() => over(null), 6_000)
    addEventListener('message', come)
    tell('renew')
  })

  const ask = (body) => fetch(location.pathname, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${pass}` }, body, credentials: 'omit' })

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  async function sendIt() {
    if (state === 'sending' || state === 'sent') return
    const words = text.value.trim()
    if (words === '') {
      say(texts.empty)
      text.setAttribute('aria-invalid', 'true')
      text.focus()
      return
    }
    text.removeAttribute('aria-invalid')
    state = 'sending'
    send.setAttribute('aria-disabled', 'true')
    send.textContent = texts.sending
    say('')
    const body = JSON.stringify({ id, text: words, place, picture: withPicture.checked ? picture : null })
    const until = Date.now() + 180_000
    let hasRenewed = false
    const failed = (sentence, link) => {
      state = 'writing'
      send.removeAttribute('aria-disabled')
      send.textContent = texts.again
      say(sentence, link)
    }
    for (;;) {
      let answer
      let json = {}
      try {
        answer = await ask(body)
        json = await answer.json().catch(() => ({}))
      } catch {
        return failed(texts.noLine)
      }
      if (answer.ok) return sent(json.state)
      if (answer.status === 401 && !hasRenewed) {
        hasRenewed = true
        const next = await renew()
        if (next) {
          pass = next
          continue
        }
        const link = document.createElement('a')
        Object.assign(link, { href: preview.signIn, target: '_blank', rel: 'noopener', textContent: texts.signIn })
        return failed(texts.signedOut, link)
      }
      if (answer.status === 503 && json.error?.code === 'workspace_starting' && Date.now() < until) {
        say(texts.starts)
        await wait(4_000)
        continue
      }
      return failed(json.error?.message ?? texts.failed)
    }
  }

  function sent(how) {
    state = 'sent'
    send.removeAttribute('aria-disabled')
    send.textContent = sendText
    form.classList.add('sent')
    say(how === 'queued' ? (isChat ? texts.waitsChat : texts.waitsThread) : isChat ? texts.inChat : texts.inThread)
    by('close').focus()
    size()
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void sendIt()
  })
  text.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void sendIt() } })
  addEventListener('keydown', (event) => { if (event.key === 'Escape') away() })
  // Words that were not sent stay in the card for the next time
  const away = () => tell(state === 'sent' || text.value.trim() === '' ? 'close' : 'aside')
  by('cancel').addEventListener('click', away)
  by('close').addEventListener('click', () => tell('close'))
  withPicture.addEventListener('change', () => { shot.hidden = !withPicture.checked; hint() })
  text.maxLength = most
  addEventListener('message', (event) => {
    if (event.source === parent && event.origin === preview.origin && event.data?.nexgile === 'place' && event.data.place) void take(event.data)
  })
  tell('ready')
})()
