// The only file that talks to Gemini. Uses Node's built-in fetch, so there is
// nothing to install.

const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-3.1-flash-lite';
// A normal call takes 1 to 2 seconds. When the free tier is busy Google can hold
// a request without answering, or answer 503, so a stuck or refused call is
// given up and tried again after a short pause, up to three times in all.
const TIMEOUT_MS = 15_000;
const ATTEMPTS = 3;
export const retryPause = { ms: 1500 }; // multiplied by the attempt number; tests set it to 0

const BUSY = 'Gemini is busy right now, which happens on the free tier. Wait a few seconds, then try again.';
const pause = (attempt) => new Promise((r) => setTimeout(r, retryPause.ms * attempt));

// An error whose message is safe and useful to show to the student.
export class ModelError extends Error {}

// `timeoutMs` lets a slower request, such as audio, wait longer per attempt.
export async function callGemini({ system, input, schema, thinking, task, timeoutMs = TIMEOUT_MS }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new ModelError('No Gemini API key is set. Add GEMINI_API_KEY to the .env file, then restart the server.');

  const payload = JSON.stringify({
    model: (task === 'label' && process.env.GEMINI_LABEL_MODEL) || process.env.GEMINI_MODEL || DEFAULT_MODEL,
    system_instruction: system,
    input,
    store: false, // by default Google keeps each request; this turns that off
    generation_config: { thinking_level: thinking },
    response_format: { type: 'text', mime_type: 'application/json', schema },
  });

  // A stuck call, a server hiccup (5xx) or an unusable answer is tried again.
  // Key, quota and request errors are not, because trying again cannot fix them.
  for (let attempt = 1; ; attempt++) {
    const last = attempt >= ATTEMPTS;
    if (attempt > 1) await pause(attempt - 1);
    let response;
    let body;
    try {
      response = await fetch(URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await response.json().catch(() => null);
      if (Array.isArray(body)) body = body[0]; // some errors arrive wrapped in a list
    } catch (err) {
      console.error(`Gemini could not be reached (attempt ${attempt}):`, err.message);
      if (!last) continue;
      // A timeout means Google was too slow; anything else means it was not reached at all.
      throw new ModelError(err.name === 'TimeoutError' ? BUSY : 'Margaret could not be reached. Check the internet connection and try again.');
    }

    if (!response.ok) {
      console.error(`Gemini error ${response.status} (attempt ${attempt}):`, body?.error?.message ?? 'no details');
      if (response.status === 429) throw new ModelError('The free Gemini limit has been reached. Wait a minute, then try again.');
      if ([401, 403].includes(response.status) || /api key/i.test(body?.error?.message)) throw new ModelError('Gemini did not accept the API key. Check the .env file, then restart the server.');
      if (response.status >= 500 && !last) continue;
      if (response.status >= 500) throw new ModelError(BUSY);
      throw new ModelError('Margaret could not answer just now. Please try again.');
    }

    try {
      return { data: JSON.parse(outputText(body)), usage: readUsage(body.usage) };
    } catch {
      // A short sample shows what came back, so the cause can be found.
      console.error(`Gemini returned something that was not JSON (attempt ${attempt}):`, JSON.stringify(body)?.slice(0, 400));
      if (last) throw new ModelError('Margaret could not answer just now. Please try again.');
    }
  }
}

function outputText(body) {
  return (body?.steps ?? [])
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('');
}

// Thinking tokens are billed as output, so they are counted there.
function readUsage(usage = {}) {
  return {
    input: usage.total_input_tokens ?? 0,
    output: (usage.total_output_tokens ?? 0) + (usage.total_thought_tokens ?? 0),
  };
}
