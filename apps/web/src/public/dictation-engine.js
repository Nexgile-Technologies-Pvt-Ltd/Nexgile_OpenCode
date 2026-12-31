// EVR-3: starts the worker of the speech model for the page around this one and carries its messages (apps/web/src/dictation/engine.ts). It fetches
// nothing and knows nothing: the sound comes from the page and goes to the worker of this same address.
addEventListener('message', (event) => {
  const port = event.ports[0]
  if (event.source !== parent || event.origin !== location.origin || !port) return
  const script = new URL(String(event.data), location.origin)
  if (script.origin !== location.origin) return
  const worker = new Worker(script, { type: 'module', name: 'speech-model' })
  worker.onmessage = ({ data }) => port.postMessage(data)
  worker.onerror = (problem) => port.postMessage({ broken: problem.message || 'the worker of the speech model stopped' })
  port.onmessage = ({ data }) => worker.postMessage(data, data.type === 'hear' ? [data.request.samples.buffer] : [])
}, { once: true })
