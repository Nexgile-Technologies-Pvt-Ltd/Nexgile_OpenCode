import { describe, expect, test } from 'bun:test'
import { isOld, MAKER_IDS, makerAt, MAKERS_OF_RULES, MAKERS_READ, MODEL_MAKERS, placeOfRegion, whoGets } from '../index.ts'

describe('the makers of models that are ready to choose', () => {
  test('each one has an address that is reached safely, a page for its key, and pages for what it says about data', () => {
    expect(MODEL_MAKERS.map(({ id }) => id)).toEqual([...MAKER_IDS])
    for (const { addresses, keyAt, data, limits, docs, sign, onlyTries } of MODEL_MAKERS) {
      expect(addresses[0]!.id).toBe('hosted')
      for (const { address, example, places } of addresses) {
        // null: somebody types it, and an example shows how one looks
        expect(address === null ? typeof example : /^https:\/\/[^?#]+[^/?#]$/.test(address)).toBe(address === null ? 'string' : true)
        expect(places.length).toBeGreaterThan(0)
      }
      for (const page of [keyAt, data.where, data.learnsPage, limits.page, docs, ...(onlyTries ? [onlyTries] : [])]) expect(page).toMatch(/^https:\/\//)
      expect(sign).toHaveLength(1)
    }
    expect(MAKERS_READ).toMatch(/^\d{4}-\d\d-\d\d$/)
  })

  test('a host says who the maker is, also when somebody has typed it by hand or knows its old name', () => {
    expect(makerAt('https://api.groq.com/openai/v1')).toMatchObject({ maker: 'groq', id: 'hosted' })
    expect(makerAt('https://API.GROQ.com/openai/v1/')).toMatchObject({ maker: 'groq' })
    expect(makerAt('https://api.x.ai/v1')).toMatchObject({ maker: 'xai', id: 'hosted' })
    expect(makerAt('https://us.api.grok.com/v1')).toMatchObject({ maker: 'xai', id: 'us', places: ['us'], morePercent: 10 })
    expect(makerAt('https://us-api.together.ai/v1')).toMatchObject({ maker: 'together', morePercent: 25 })
    expect(makerAt('https://jp.api.openai.com/v1')).toMatchObject({ maker: 'openai', places: ['others'] })
    expect(makerAt('https://ca.api.openai.com/v1')).toMatchObject({ places: ['canada'] })
    // a name that only looks like it
    for (const other of ['https://api.groq.com.example.test/v1', 'https://example.test/api.groq.com', 'no address', 'https://evil-endpoints.huggingface.cloud/v1']) expect(makerAt(other)).toBeNull()
  })

  test('an endpoint of one\'s own at Hugging Face says its region in its name', () => {
    const at = (region: string, cloud = 'aws') => makerAt(`https://abc123.${region}.${cloud}.endpoints.huggingface.cloud/v1`)
    expect(at('eu-west-1')).toMatchObject({ maker: 'hugging-face', id: 'own', places: ['eu'] })
    expect(at('us-east-1')).toMatchObject({ places: ['us'] })
    expect(at('europe-west4', 'gcp')).toMatchObject({ places: ['eu'] })
  })

  test('the name of a region says the part of the world, and only that', () => {
    expect(['eu-central-1', 'europe-west4', 'eu-west-2', 'europe-west2', 'europe-west6', 'eu-central-2', 'us-gov-west-1', 'us-central1', 'eastus2', 'ca-central-1', 'northamerica-northeast1', 'cn-north-1', 'ap-south-1', 'eus-1'].map(placeOfRegion))
      .toEqual(['eu', 'eu', 'others', 'others', 'others', 'others', 'us', 'us', 'us', 'canada', 'canada', 'china', 'others', 'others'])
  })

  test('for the rules of an organisation the address counts, and not what somebody has written beside it', () => {
    expect(whoGets({ kind: 'openai-compatible', address: 'https://api.deepseek.com', maker: 'mistral' })).toEqual({ maker: 'deepseek', makers: ['deepseek'], places: ['china'] })
    // a program in front of it: nobody knows where it is
    expect(whoGets({ kind: 'openai-compatible', address: 'https://models.example.test/v1', maker: 'groq' })).toEqual({ maker: 'groq', makers: ['groq'], places: ['unknown'] })
    // a program in front of a service that sends a text on changes nothing about who gets it
    expect(whoGets({ kind: 'openai-compatible', address: 'https://models.example.test/v1', maker: 'openrouter' }, 'openai/gpt-oss-120b').makers).toContain('groq')
    expect(whoGets({ kind: 'openai-compatible', address: 'https://models.example.test/v1' })).toEqual({ maker: null, makers: [], places: ['unknown'] })
    expect(whoGets({ kind: 'openai-compatible', address: 'https://models.example.test/v1', labels: ['eu', 'no-training'] })).toEqual({ maker: null, makers: [], places: ['eu'] })
    // a label says nothing about a place that is known
    expect(whoGets({ kind: 'openai-compatible', address: 'https://api.deepseek.com', labels: ['eu'] }).places).toEqual(['china'])
    expect(whoGets({ kind: 'google-gemini', address: 'http://127.0.0.1:4160/google-gemini' })).toEqual({ maker: 'google-gemini', makers: ['google-gemini'], places: ['unknown'] })
    expect(whoGets({ kind: 'on-this-machine' })).toEqual({ maker: null, makers: [], places: [] })
  })

  test('the clouds say their region, and a profile of Amazon Bedrock says more', () => {
    expect(whoGets({ kind: 'amazon-bedrock', region: 'eu-central-1' }, 'anthropic.claude-opus-5-6')).toEqual({ maker: 'amazon-bedrock', makers: ['amazon-bedrock'], places: ['eu'] })
    expect(whoGets({ kind: 'amazon-bedrock', region: 'eu-central-1' }, 'global.anthropic.claude-opus-5-6').places).toContain('us')
    expect(whoGets({ kind: 'google-vertex', location: 'global' }).places).toContain('others')
    expect(whoGets({ kind: 'google-vertex', location: 'europe-west4' })).toEqual({ maker: 'google-vertex', makers: ['google-vertex'], places: ['eu'] })
    expect(whoGets({ kind: 'azure-openai', address: 'https://example.openai.azure.com' })).toEqual({ maker: 'azure', makers: ['azure'], places: ['unknown'] })
  })

  test('a service that sends a text on to others: everybody who can get it counts', () => {
    const at = (address: string, model: string) => whoGets({ kind: 'openai-compatible', address }, model).makers
    const [router, face] = ['https://openrouter.ai/api/v1', 'https://router.huggingface.co/v1']
    expect(at(router, 'deepseek/deepseek-v4.1')).toEqual(['openrouter', 'groq', 'together', 'nvidia-nim', 'azure', 'amazon-bedrock', 'google-vertex', 'deepseek'])
    // a model that its maker and the clouds alone have goes to nobody else
    expect(at(router, 'openai/gpt-6')).toEqual(['openrouter', 'openai', 'azure', 'amazon-bedrock'])
    expect(at(router, '~anthropic/claude-opus-latest')).toEqual(['openrouter', 'anthropic', 'amazon-bedrock', 'google-vertex', 'azure'])
    expect(at(router, 'openai/gpt-oss-120b')).toContain('groq')
    expect(at(router, 'qwen/qwen4-max')).not.toContain('deepseek')
    // it chooses the model itself
    for (const name of ['openrouter/auto', 'nobody-knows-this']) expect(at(router, name)).toHaveLength(MAKERS_OF_RULES.length)
    expect(at(face, 'openai/gpt-oss-120b')).toEqual(['hugging-face', 'groq', 'together', 'cohere'])
    expect(at(face, 'openai/gpt-oss-120b:groq')).toEqual(['hugging-face', 'groq'])
    expect(at(face, 'openai/gpt-oss-120b:cerebras')).toEqual(['hugging-face'])
    expect(at(face, 'openai/gpt-oss-120b:cheapest')).toHaveLength(4)
    // an endpoint of one's own answers by itself
    expect(at('https://abc123.eu-west-1.aws.endpoints.huggingface.cloud/v1', 'openai/gpt-oss-120b')).toEqual(['hugging-face'])
  })

  test('what was read more than 90 days ago is old', () => {
    expect([isOld('2026-12-31', '2027-03-31'), isOld('2026-12-31', '2027-04-01'), isOld('2026-12-31', '2026-12-31')]).toEqual([false, true, false])
  })
})
