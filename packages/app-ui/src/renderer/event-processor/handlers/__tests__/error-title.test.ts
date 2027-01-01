import { expect, it } from 'bun:test'
import { processEvent } from '../../processor'

const state = () => ({ session: { id: 's', messages: [], lastMessageAt: 1, isProcessing: true } as any, streaming: null })

it('an error is called at once what it is called after a reload, and "Error" where the server gave it no name', () => {
  const said = (title?: string) => processEvent(state(), { type: 'error', sessionId: 's', error: 'A rule does not let this go to a model.', ...(title ? { title } : {}) }).state.session.messages
  expect(said('Not sent to a model')).toMatchObject([{ role: 'error', content: 'A rule does not let this go to a model.', errorTitle: 'Not sent to a model' }])
  expect(said()[0]).not.toHaveProperty('errorTitle')
})
