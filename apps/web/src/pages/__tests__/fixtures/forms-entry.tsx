/**
 * Browser fixture of ../error-summary.browser.test.ts (WEB-12): `/orgs/new` renders the real CreateOrgPage (its own
 * checks fail before any request), `/touched` a form whose errors show only once a submit marks its fields as touched,
 * as the secrets, SSO, token and AI connection forms do.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import CreateOrgPage from '../../CreateOrgPage'
import { useErrorSummary } from '../../error-summary'
import { TextField } from '../../page-parts'

setupI18n([initReactI18next])

function TouchedForm() {
  const [touched, setTouched] = useState(false)
  const [city, setCity] = useState('Pune')
  const [code, setCode] = useState('')
  const cityError = touched && !city ? 'Enter a city' : null
  const codeError = touched && !code ? 'Enter a code' : null
  const errors = useErrorSummary([
    { id: 'city', label: 'City', message: cityError },
    { id: 'code', label: 'Code', message: codeError },
  ])
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        setTouched(true)
        if (!city || !code) errors.show(true)
      }}
    >
      {errors.summary}
      <TextField id="city" label="City" value={city} error={cityError} onChange={event => setCity(event.target.value)} />
      <TextField id="code" label="Code" value={code} error={codeError} onChange={event => setCode(event.target.value)} />
      <button type="submit">Save</button>
    </form>
  )
}

createRoot(document.getElementById('root')!).render(window.location.pathname === '/touched' ? <TouchedForm /> : <CreateOrgPage />)
