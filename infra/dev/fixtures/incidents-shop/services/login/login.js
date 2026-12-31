/** Signs somebody in, and keeps the session in the session store. */
export async function signIn(people, sessions, { email, password }) {
  const person = await people.find(email)
  if (!person || !(await people.knows(person, password))) return { ok: false, why: 'wrong' }
  const id = crypto.randomUUID()
  if (!(await sessions.keep(id, person.id))) return { ok: false, why: 'session not kept' }
  return { ok: true, session: id }
}
