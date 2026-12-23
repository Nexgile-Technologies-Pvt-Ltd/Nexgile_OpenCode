import { useEffect, useState } from 'preact/hooks'

interface Progress {
  bike: string
  status: string
  steps: string[]
}

/** What a customer sees after the link in the message: how far the repair is. */
export function Status(props: { code: string }) {
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const load = async () => {
      const answer = await fetch(`/api/status/${props.code}`)
      const body = await answer.json()
      if (answer.ok) setProgress(body)
      else setError(body.error)
    }
    load().catch(() => setError('The page cannot be loaded now. Try again in a minute.'))
  }, [props.code])

  if (error) return <p role="alert">{error}</p>
  if (!progress) return <p>Loading…</p>
  return (
    <main>
      <h1>{progress.bike}</h1>
      <ol>
        {progress.steps.map((step) => (
          <li key={step} aria-current={step === progress.status ? 'step' : undefined}>{step}</li>
        ))}
      </ol>
    </main>
  )
}
