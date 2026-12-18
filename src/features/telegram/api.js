/** One call to Telegram. Errors never contain the bot token. */
export async function callTelegram(token, method, body = {}, { timeoutMs = 30_000, signal } = {}) {
  let response
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
    })
  } catch (error) {
    throw Object.assign(new Error(`Telegram could not be reached (${error.name}).`), { aborted: Boolean(signal?.aborted) })
  }
  const data = await response.json().catch(() => ({}))
  if (!data.ok) {
    throw Object.assign(new Error(`Telegram said: ${data.description ?? response.status}`), {
      code: data.error_code ?? response.status,
      retryAfter: data.parameters?.retry_after,
    })
  }
  return data.result
}
