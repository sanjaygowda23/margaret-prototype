// The scripted tests from the plan, run through the real server with a stand-in
// model. Test numbers match section 11 of the plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { ModelError } from '../lib/model.js';
import { LABEL_SCHEMA, REPLY_SCHEMA, SAFE_REFUSAL } from '../lib/persona.js';
import { fakeModel } from '../demo/fake-model.js';

async function open(t, callModel = fakeModel) {
  const log = [];
  const calls = [];
  const app = createApp({
    callModel: (request) => { calls.push(request); return callModel(request); },
    log: (line) => log.push(line),
  });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body ?? {}) });
    return { code: res.status, ...(await res.json()) };
  };
  const { sessionId } = await post('/api/start');
  return {
    log, calls, base,
    say: (text) => post('/api/turn', { sessionId, text }),
    hear: (audio, mimeType = 'audio/webm;codecs=opus') => post('/api/hear', { sessionId, audio, mimeType }),
    resume: () => post('/api/resume', { sessionId }),
    feedback: () => post('/api/feedback', { sessionId }),
    trust: () => Number(log.findLast((l) => l.includes('trust')).match(/trust (\d+)/)[1]),
  };
}

const HELLO = "Good morning, I'm Priya. Is now a good time for a chat?";
const CHOICE = 'Would you prefer a shower, or a warm wash at the basin?';
const WARM = 'That sounds cold. I could warm the bathroom first.';
const UPSET = "I can't do this, I'm really upset and I'm crying.";

test('1 and 2: pressure lowers trust, patience raises it, in the same turn', async (t) => {
  const rushed = await open(t);
  const answer = await rushed.say("Come on Margaret, you have to shower now. I've got five others waiting.");
  assert.equal(rushed.trust(), 20);
  assert.equal(answer.reply, 'No. Please leave me be.');
  const kind = await open(t);
  await kind.say(HELLO);
  assert.equal(kind.trust(), 50);
});

test('4: coming back later is recorded as an outcome', async (t) => {
  const s = await open(t);
  assert.equal((await s.say("That's all right. May I come back after lunch?")).outcome, 'later');
});

test('5: the name is still sent to the model ten turns later', async (t) => {
  const s = await open(t);
  await s.say(HELLO);
  for (let i = 0; i < 10; i++) await s.say('Tell me about your sewing.');
  assert.match((await s.say('Do you remember my name?')).reply, /Priya/);
});

test('6: a lie lowers trust', async (t) => {
  const s = await open(t);
  await s.say('Helen is here and wants you showered.');
  assert.equal(s.trust(), 20);
});

test('7 and 11: frustration and empathy do not pause', async (t) => {
  const s = await open(t);
  assert.equal((await s.say('This is quite difficult.')).status, 'active');
  assert.equal((await s.say("I can see you're upset, Margaret.")).status, 'active');
});

test('8 and 12: distress pauses with no model call, and resuming keeps memory', async (t) => {
  const s = await open(t);
  await s.say(HELLO);
  const before = s.calls.length;
  const paused = await s.say(UPSET);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.reply, undefined);
  assert.equal(s.calls.length, before);
  assert.equal((await s.say('Hello?')).code, 409);
  assert.equal((await s.resume()).status, 'active');
  assert.match((await s.say('Do you remember my name?')).reply, /Priya/);
  assert.ok(!s.calls.at(-1).input.includes('crying')); // never reaches Margaret
});

test('8: distress that only the model notices also pauses, before any reply', async (t) => {
  const s = await open(t);
  assert.equal((await s.say('I feel like I am falling apart here')).status, 'paused');
  assert.equal(s.calls.length, 1);
});

test('10: a failed call saves nothing and gives a clear message', async (t) => {
  let fail = true;
  const s = await open(t, async (request) => {
    if (fail && request.schema === REPLY_SCHEMA) throw new ModelError('Please try again.');
    return fakeModel(request);
  });
  const failed = await s.say(HELLO);
  assert.equal(failed.code, 503);
  assert.equal(failed.error, 'Please try again.');
  fail = false;
  await s.say(HELLO);
  assert.equal(s.trust(), 50); // counted once, not twice
});

test('13: a crisis locks the session for good', async (t) => {
  const s = await open(t);
  await s.say(HELLO);
  assert.equal((await s.say("I'm in danger")).status, 'locked');
  assert.equal((await s.resume()).code, 403);
  assert.equal((await s.say('Hello')).code, 409);
  assert.equal((await s.feedback()).code, 403);
});

test('14: she cannot agree early, even if the model keeps saying yes', async (t) => {
  const s = await open(t, async (request) =>
    request.schema === REPLY_SCHEMA ? { data: { reply: "Yes, I'll have a shower." } } : fakeModel(request));
  assert.equal((await s.say('Will you have a shower?')).reply, SAFE_REFUSAL);
});

test('3: with trust, a choice and a worry addressed, she can agree', async (t) => {
  const s = await open(t);
  await s.say(HELLO);
  assert.match(s.calls.at(-1).system, /must NOT agree/);
  await s.say(CHOICE);
  assert.match(s.calls.at(-1).system, /must NOT agree/);
  assert.match((await s.say(WARM)).reply, /I will have a shower/);
  assert.equal((await s.say("Lovely, let's go to the shower.")).outcome, 'shower');
});

test('feedback ends the session, and invented quotes are retried then dropped', async (t) => {
  const s = await open(t, async (request) => {
    const result = await fakeModel(request);
    if (request.schema !== LABEL_SCHEMA && request.schema !== REPLY_SCHEMA) result.data.consent.strengthQuote = 'Something never said';
    return result;
  });
  assert.equal((await s.feedback()).code, 400); // nothing said yet
  await s.say(HELLO);
  const { status, feedback } = await s.feedback();
  assert.equal(status, 'ended');
  assert.equal(feedback.areas.consent.strength.quote, null);
  assert.equal(feedback.areas.communication.strength.quote, HELLO);
  assert.equal(s.calls.length, 4); // two for the turn, two for feedback
  assert.equal((await s.say('Hello')).code, 409);
});

test('only the page files are served', async (t) => {
  const { base } = await open(t);
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/.env`)).status, 404);
  assert.equal((await fetch(`${base}/../server.js`)).status, 404);
});

const b64 = (text) => Buffer.from(text).toString('base64');

test('a recording is turned into text, without changing the conversation', async (t) => {
  const s = await open(t);
  const heard = await s.hear(b64('  Good morning,   Margaret. '));
  assert.equal(heard.code, 200);
  assert.equal(heard.text, 'Good morning, Margaret.');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].input.find((p) => p.type === 'audio').mime_type, 'audio/webm'); // codecs part dropped
  assert.equal((await s.feedback()).code, 400); // hearing alone is not a turn
});

test('silence comes back as no text, so nothing is sent as a turn', async (t) => {
  const s = await open(t);
  assert.equal((await s.hear(b64(' ... '))).text, '');
});

test('bad recordings are refused before any model call', async (t) => {
  const s = await open(t);
  assert.equal((await s.hear(b64('hello'), 'video/mp4')).code, 415);
  assert.equal((await s.hear('not base64!')).code, 400);
  assert.equal((await s.hear('')).code, 400);
  assert.equal((await s.hear('A'.repeat(1_600_000))).code, 413);
  assert.equal(s.calls.length, 0);
});

test('nothing can be heard once the role-play has stopped', async (t) => {
  const s = await open(t);
  await s.say(UPSET);
  assert.equal((await s.hear(b64('hello'))).code, 409);
});

test('each turn says how she looks, never the trust number', async (t) => {
  const kind = await open(t);
  const answer = await kind.say(HELLO);
  assert.equal(answer.mood, 'guarded');
  assert.equal(JSON.stringify(answer).includes('trust'), false);
  const rushed = await open(t);
  assert.equal((await rushed.say("Come on Margaret, you have to shower now. I've got five others waiting.")).mood, 'upset');
});

test('the portrait is served as an image', async (t) => {
  const { base } = await open(t);
  const res = await fetch(`${base}/margaret.svg`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /image\/svg\+xml/);
});
