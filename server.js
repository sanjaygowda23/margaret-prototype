// Routes and session memory. Sessions live in this process only and are never
// written to disk.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { callGemini, ModelError } from './lib/model.js';
import { checkDistress } from './lib/safety.js';
import { newState, applyLabels, soundsLikeAgreement, trustLevel } from './lib/trust.js';
import { OPENING_LINE, SAFE_REFUSAL, labelRequest, cleanLabels, replyRequest, cleanReply } from './lib/persona.js';
import { feedbackRequest, checkFeedback } from './lib/feedback.js';
import { audioType, MAX_AUDIO_CHARS, hearRequest, cleanHeard } from './lib/hearing.js';

const MAX_CHARS = 1000;
const MAX_BODY = 20_000;
const MAX_AUDIO_BODY = MAX_AUDIO_CHARS + 2_000;
const SESSION_LIFE_MS = 2 * 60 * 60 * 1000;

const PAGES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/margaret.svg': ['margaret.svg', 'image/svg+xml'],
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// `callModel` can be swapped for a stand-in, which is how the tests run without
// a key. `log` prints Margaret's hidden state to the terminal when SHOW_STATE=1.
export function createApp({ callModel = callGemini, log = () => {} } = {}) {
  const sessions = new Map();

  async function ask(session, request) {
    const { data, usage } = await callModel(request);
    session.usage.calls += 1;
    session.usage.input += usage?.input ?? 0;
    session.usage.output += usage?.output ?? 0;
    return data;
  }

  function pause(session, level) {
    session.status = level === 'crisis' ? 'locked' : 'paused';
    log(`session ${session.status}`);
    return { status: session.status };
  }

  const routes = {
    '/api/start': async () => {
      const now = Date.now();
      for (const [id, s] of sessions) if (now - s.startedAt > SESSION_LIFE_MS) sessions.delete(id);

      const sessionId = randomUUID();
      sessions.set(sessionId, {
        status: 'active', // active, paused, locked or ended
        busy: false,
        startedAt: now,
        messages: [{ who: 'margaret', text: OPENING_LINE }],
        state: newState(),
        usage: { calls: 0, input: 0, output: 0 },
      });
      return { sessionId, status: 'active', reply: OPENING_LINE };
    },

    '/api/turn': async (session, body) => {
      if (session.status !== 'active') throw new HttpError(409, `The role-play is ${session.status}.`);
      const said = typeof body.text === 'string' ? body.text.trim() : '';
      if (!said) throw new HttpError(400, 'Nothing was heard. Please try again.');
      if (said.length > MAX_CHARS) throw new HttpError(400, 'That was very long. Try saying a little at a time.');

      // 1. Safety first, in code, before any model call.
      const inCode = checkDistress(said);
      if (inCode !== 'none') return pause(session, inCode);

      // 2. Call 1 labels what the student said. It does not write a reply.
      const labels = cleanLabels(await ask(session, labelRequest(session.messages, said)));
      if (labels.distress !== 'none') return pause(session, labels.distress);

      // 3. The code decides trust, memory and whether she may agree.
      const state = applyLabels(session.state, labels);

      // 4. Call 2 writes Margaret's reply, already knowing all of that.
      let reply = cleanReply(await ask(session, replyRequest(session.messages, said, state)));
      if (!state.mayAgree && soundsLikeAgreement(reply)) {
        log(`rejected reply: ${reply}`);
        const warning = `Your last attempt was "${reply}". That agrees to a wash, which you must not do yet. Write a different reply that does not agree.`;
        reply = cleanReply(await ask(session, replyRequest(session.messages, said, state, warning)));
        if (soundsLikeAgreement(reply)) reply = SAFE_REFUSAL;
      }

      // 5. Save only now, so a failed call leaves the session as it was.
      session.state = state;
      session.messages.push({ who: 'student', text: said }, { who: 'margaret', text: reply });
      log(`${state.history.at(-1).behaviours.join(', ') || 'no labels'} | trust ${state.trust} | may agree: ${state.mayAgree} | outcome: ${state.outcome}`);
      // Her mood is shown as her expression, as a carer would see it. The
      // trust number itself never leaves the server.
      return { status: 'active', reply, outcome: state.outcome, mood: trustLevel(state.trust) };
    },

    // Turns a recording into text and gives it back. It changes nothing in the
    // conversation: the page then sends the text to /api/turn, as if typed.
    '/api/hear': async (session, body) => {
      if (session.status !== 'active') throw new HttpError(409, `The role-play is ${session.status}.`);
      const type = audioType(body.mimeType);
      if (!type) throw new HttpError(415, 'That recording format is not supported. Please type instead.');
      if (typeof body.audio !== 'string' || !body.audio || !/^[A-Za-z0-9+/]+=*$/.test(body.audio)) {
        throw new HttpError(400, 'The recording could not be read. Please try again.');
      }
      if (body.audio.length > MAX_AUDIO_CHARS) throw new HttpError(413, 'That recording was too long. Try saying a little at a time.');
      const text = cleanHeard(await ask(session, hearRequest(body.audio, type)));
      log(`heard: ${text || '(nothing)'}`);
      return { text };
    },

    '/api/resume': async (session) => {
      if (session.status === 'locked') throw new HttpError(403, 'This role-play cannot be resumed. Please speak to your trainer.');
      if (session.status !== 'paused') throw new HttpError(409, `The role-play is ${session.status}.`);
      session.status = 'active';
      return { status: 'active' };
    },

    '/api/feedback': async (session) => {
      if (session.status === 'locked') throw new HttpError(403, 'This role-play has stopped. Please speak to your trainer.');
      if (session.feedback) return { status: 'ended', feedback: session.feedback };

      const said = session.messages.filter((m) => m.who === 'student').map((m) => m.text);
      if (said.length === 0) throw new HttpError(400, 'Talk with Margaret first, then ask for feedback.');

      let result = checkFeedback(await ask(session, feedbackRequest(session.messages, session.state)), said);
      if (result.badQuotes.length) {
        log(`quotes not in the transcript: ${result.badQuotes.join(' | ')}`);
        result = checkFeedback(await ask(session, feedbackRequest(session.messages, session.state, result.badQuotes)), said);
      }
      // Any quote that still fails is null by now, so it is never shown.
      session.feedback = result.feedback;
      session.status = 'ended';
      const { calls, input, output } = session.usage;
      log(`session used ${calls} calls, ${input} input tokens, ${output} output tokens`);
      return { status: 'ended', feedback: session.feedback };
    },
  };

  async function handleApi(path, req) {
    const body = await readJson(req, path === '/api/hear' ? MAX_AUDIO_BODY : MAX_BODY);
    if (path === '/api/start') return routes[path]();

    const session = sessions.get(body.sessionId);
    if (!session) throw new HttpError(404, 'This session is no longer available. Please start again.');
    if (session.busy) throw new HttpError(409, 'Margaret is still answering.');
    session.busy = true;
    try {
      return await routes[path](session, body);
    } finally {
      session.busy = false;
    }
  }

  return http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    try {
      if (req.method === 'POST' && Object.hasOwn(routes, path)) {
        return sendJson(res, 200, await handleApi(path, req));
      }
      if (req.method === 'GET' && Object.hasOwn(PAGES, path)) {
        const [file, type] = PAGES[path];
        const content = await readFile(new URL(`./public/${file}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        return res.end(content);
      }
      sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      if (err instanceof ModelError) return sendJson(res, 503, { error: err.message });
      console.error(err);
      sendJson(res, 502, { error: 'Margaret could not answer just now. Please try again.' });
    }
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJson(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'That message was too large.');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch {
    // falls through to the error below
  }
  throw new HttpError(400, 'The request was not valid JSON.');
}

// Start the server only when this file is run directly, not when tests import it.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile(fileURLToPath(new URL('./.env', import.meta.url)));
  } catch {
    // No .env file. The key may be set another way, and /api/turn explains if not.
  }
  const port = Number(process.env.PORT) || 3000;
  const log = process.env.SHOW_STATE === '1' ? (line) => console.log(`  ${line}`) : undefined;
  createApp({ log }).listen(port, '127.0.0.1', () => {
    console.log(`Margaret is ready: open http://localhost:${port} in Chrome`);
    if (!process.env.GEMINI_API_KEY) console.log('Warning: GEMINI_API_KEY is not set. Copy .env.example to .env and add your key.');
  });
}
