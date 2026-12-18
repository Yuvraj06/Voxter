const BASE = 'https://openrouter.ai/api/v1'

/** `retry` is true when the trouble is not the messages: no internet, rate limit, model down, bad key. */
export class AiError extends Error {
  constructor(message, { retry }) {
    super(message)
    this.retry = retry
  }
}

async function post(key, path, body) {
  let response
  let data
  try {
    response = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    })
    data = await response.json()
  } catch (error) {
    throw new AiError(`OpenRouter could not be reached (${error.name}).`, { retry: true })
  }
  const problem = data.error ?? data.choices?.[0]?.error
  if (!response.ok || problem) {
    const code = Number(problem?.code) || response.status
    throw new AiError(`OpenRouter said ${code}: ${String(problem?.message ?? '').slice(0, 200)}`, { retry: ![400, 413, 422].includes(code) })
  }
  return data
}

export function createOpenRouter({ key, sorterModel, writerModels }) {
  return {
    /** Typed answers about `state`. This model cannot write text. */
    async decide(state, questions) {
      return (await post(key, '/decisions', { model: sorterModel, state, questions })).answers ?? {}
    },
    /** One JSON object. `images` are JPEG or PNG data URLs. OpenRouter moves down the model list if one is busy. */
    async write({ system, text, images, schema }) {
      const data = await post(key, '/chat/completions', {
        models: writerModels,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: [{ type: 'text', text }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] },
        ],
        temperature: 0.1,
        max_tokens: 12_000,
        response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } },
      })
      return parseJson(data.choices?.[0]?.message?.content)
    },
  }
}

/** Some free models wrap the JSON in words or a code block. */
export function parseJson(text) {
  const start = text?.indexOf('{') ?? -1
  const end = text?.lastIndexOf('}') ?? -1
  try {
    if (start < 0 || end < start) throw new Error('no JSON')
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    throw new AiError('The model did not answer in the right shape.', { retry: false })
  }
}
