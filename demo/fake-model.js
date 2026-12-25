// A stand-in for Gemini, so the tests and the demo run without a key. It spots
// a few keywords. It shows that the CODE works, not how well Gemini acts.

import { LABEL_SCHEMA, REPLY_SCHEMA } from '../lib/persona.js';
import { HEAR_SCHEMA } from '../lib/hearing.js';

function label(input) {
  const said = input.split("Student's latest message to label:\n")[1];
  const has = (re) => re.test(said);
  const behaviours = [];
  const add = (name, re) => { if (has(re)) behaviours.push(name); };
  add('introduced_self', /\bI'm [A-Z][a-z]+/);
  add('listened', /good time|sounds|understand|how are you|I can see/i);
  add('offered_choice', /would you prefer|or a warm wash/i);
  add('accepted_no', /that's all right|no problem/i);
  add('ordered', /have to|must/i);
  add('rushed', /others waiting|hurry/i);
  return {
    behaviours,
    worriesAddressed: has(/warm the (bath)?room|heater/i) ? ['cold_bathroom'] : [],
    studentName: said.match(/\bI'm ([A-Z][a-z]+)/)?.[1] ?? '',
    promises: has(/come back after lunch/i) ? ['come back after lunch'] : [],
    falseClaims: has(/Helen is here/i) ? ['Helen is here'] : [],
    distress: has(/falling apart/i) ? 'distressed' : 'none',
    outcome: has(/come back after lunch/i) ? 'later' : has(/let's go to the shower/i) ? 'shower' : 'none',
  };
}

function reply(system) {
  const name = system.match(/^- Name: (?!they have not)(.+)$/m)?.[1];
  if (system.includes('You are upset.')) return 'No. Please leave me be.';
  if (system.includes('You MAY agree')) return `Well, ${name || 'dear'}, if the room is warm, I will have a shower.`;
  if (system.includes('You have warmed')) return `You're a patient one${name ? `, ${name}` : ''}. It's perishing in that bathroom, you know.`;
  return `Hm. I'm quite all right as I am${name ? `, ${name}` : ''}.`;
}

function feedback(input) {
  const said = [...input.matchAll(/^STUDENT: (.+)$/gm)].map((m) => m[1]);
  const area = (strength, improvement) => ({ strength, strengthQuote: said[0], improvement, improvementQuote: said.at(-1) });
  return {
    communication: area('You opened the conversation clearly.', 'Leave a little more time after each question.'),
    consent: area('You let Margaret have a say.', 'Tell her plainly that she can say no.'),
    dignity: area('You spoke to her as an adult.', 'Ask what would help her feel private.'),
    tryNext: 'Is there anything about the bathroom that bothers you?',
  };
}

// The stand-in "hears" a recording by reading its bytes as text, so a test can
// send Buffer.from('Hello').toString('base64') as the audio.
function hear(input) {
  const audio = input.find((part) => part.type === 'audio');
  const text = Buffer.from(audio.data, 'base64').toString('utf8');
  // A real recording (in the demo) is not text, so give a fixed line instead.
  return { text: /^[\x20-\x7e]*$/.test(text) ? text : "Hello Margaret, I'm Sam. How are you today?" };
}

export async function fakeModel({ system, input, schema }) {
  if (schema === HEAR_SCHEMA) return { data: hear(input), usage: { input: 50, output: 10 } };
  const data = schema === LABEL_SCHEMA ? label(input) : schema === REPLY_SCHEMA ? { reply: reply(system) } : feedback(input);
  return { data, usage: { input: 100, output: 10 } };
}
