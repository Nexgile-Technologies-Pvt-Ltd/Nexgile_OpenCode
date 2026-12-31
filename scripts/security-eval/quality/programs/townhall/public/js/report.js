const form = document.getElementById('report')
const errors = document.getElementById('errors')
const done = document.getElementById('done')
const photo = document.getElementById('photo')
let file = null

photo.addEventListener('dragover', (event) => event.preventDefault())
photo.addEventListener('drop', (event) => {
  event.preventDefault()
  file = event.dataTransfer.files[0] ?? null
  photo.textContent = file ? file.name : 'Drag a photo here'
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const data = new FormData(form)
  if (!data.get('what') || !data.get('where')) {
    errors.hidden = false
    errors.textContent = 'Say what it is and where.'
    return
  }
  if (file) data.set('photo', file)
  await fetch('/reports', { method: 'POST', body: data })
  form.remove()
  done.textContent = 'Thank you. Somebody looks at it this week.'
})
