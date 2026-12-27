import test from 'node:test';
import assert from 'node:assert/strict';
import { callGemini, retryPause } from '../lib/model.js';

retryPause.ms = 0; // no real waiting between tries in tests

const request = { system: 's', input: 'i', schema: { type: 'object' }, thinking: 'low' };

function stub(t, status, body) {
  const sent = {};
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    Object.assign(sent, { url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify(body), { status });
  });
  t.mock.method(console, 'error', () => {});
  process.env.GEMINI_API_KEY = 'test-value';
  t.after(() => delete process.env.GEMINI_API_KEY);
  return sent;
}

test('reads the answer and token use, and asks Google not to store it', async (t) => {
  const sent = stub(t, 200, {
    status: 'completed',
    steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: '{"reply":"Hello"}' }] }],
    usage: { total_input_tokens: 50, total_output_tokens: 5, total_thought_tokens: 2 },
  });
  assert.deepEqual(await callGemini(request), { data: { reply: 'Hello' }, usage: { input: 50, output: 7 } });
  assert.equal(sent.body.store, false);
});

test('10: each failure has its own clear message', async (t) => {
  await assert.rejects(callGemini(request), /No Gemini API key/);
  stub(t, 429, { error: { message: 'quota' } });
  await assert.rejects(callGemini(request), /limit has been reached/);
  t.mock.restoreAll();
  stub(t, 400, [{ error: { message: 'API key not valid. Please pass a valid API key.' } }]); // the real shape
  await assert.rejects(callGemini(request), /did not accept the API key/);
});

test('an unusable answer or a server hiccup is tried again, up to three times, then reported', async (t) => {
  t.mock.method(console, 'error', () => {});
  process.env.GEMINI_API_KEY = 'test-value';
  t.after(() => delete process.env.GEMINI_API_KEY);
  const good = { steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"reply":"Hi"}' }] }] };
  const bad = { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'not json' }] }] };
  const replies = (list) => {
    let i = 0;
    t.mock.method(globalThis, 'fetch', async () => { const [status, body] = list[i++]; return new Response(JSON.stringify(body), { status }); });
  };

  replies([[200, bad], [200, good]]);
  assert.deepEqual((await callGemini(request)).data, { reply: 'Hi' });
  replies([[503, { error: { message: 'busy' } }], [200, good]]);
  assert.deepEqual((await callGemini(request)).data, { reply: 'Hi' });
  replies([[503, { error: { message: 'busy' } }], [503, { error: { message: 'busy' } }], [200, good]]);
  assert.deepEqual((await callGemini(request)).data, { reply: 'Hi' });
  replies([[200, bad], [200, bad], [200, bad]]);
  await assert.rejects(callGemini(request), /could not answer/);
  const busy = { error: { message: 'high demand' } };
  replies([[503, busy], [503, busy], [503, busy]]);
  await assert.rejects(callGemini(request), /Gemini is busy/);
});

test('a slow Google is reported as busy, and an unreachable one as a connection problem', async (t) => {
  t.mock.method(console, 'error', () => {});
  process.env.GEMINI_API_KEY = 'test-value';
  t.after(() => delete process.env.GEMINI_API_KEY);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); });
  await assert.rejects(callGemini(request), /Gemini is busy/);
  assert.equal(calls, 3);
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(callGemini(request), /Check the internet connection/);
});
