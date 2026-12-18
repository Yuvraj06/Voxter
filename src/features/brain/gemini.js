import { AiError, parseJson } from './openrouter.js'

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

/** The backup AI. It has the same `write` as OpenRouter, and does the sorting in the same request. */
export function createGemini({ key, model }) {
  return {
    async write({ system, text, images, schema }) {
      let response
      let data
      try {
        response = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text }, ...images.map(toPart)] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json', responseJsonSchema: schema },
          }),
          signal: AbortSignal.timeout(180_000),
        })
        data = await response.json()
      } catch (error) {
        throw new AiError(`Gemini could not be reached (${error.name}).`, { retry: true })
      }
      if (!response.ok) {
        const message = String(data.error?.message ?? '').slice(0, 200)
        // Google answers a wrong key with 400 too. That is not the fault of the messages.
        const badMessages = [400, 413].includes(response.status) && !/api key/i.test(message)
        throw new AiError(`Gemini said ${response.status}: ${message}`, { retry: !badMessages })
      }
      const parts = data.candidates?.[0]?.content?.parts ?? []
      return parseJson(parts.filter((p) => !p.thought).map((p) => p.text ?? '').join(''))
    },
  }
}

/** "data:image/jpeg;base64,..." as Gemini wants it. */
function toPart(url) {
  const [, mimeType, data] = /^data:([^;]+);base64,(.*)$/s.exec(url)
  return { inlineData: { mimeType, data } }
}
