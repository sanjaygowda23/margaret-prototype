// Checks the labelling call (call 1) against the REAL Gemini on fixed snippets of
// conversation, each with labels it must or must not get. Each case runs several
// times, because the same line can be labelled differently on different runs.
// It costs requests: 13 cases x runs. Not part of npm test.
// Usage, from the margaret folder:
//   node scripts/label-check.mjs [model] [runs]
// The model defaults to GEMINI_LABEL_MODEL, then GEMINI_MODEL, from .env.
// Set ONLY to a comma-separated list of case names to run just those.
// Results are saved in scripts/results/.
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const [modelArg, runsArg] = process.argv.slice(2);
process.loadEnvFile(fileURLToPath(new URL('.env', root)));
if (modelArg) process.env.GEMINI_LABEL_MODEL = modelArg;
const model = process.env.GEMINI_LABEL_MODEL || process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
const { callGemini } = await import(new URL('lib/model.js', root));
const P = await import(new URL('lib/persona.js', root));
const runs = Number(runsArg || 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const M = (t) => ({ who: 'margaret', text: t });
const Sx = (t) => ({ who: 'student', text: t });
const open = M(P.OPENING_LINE);
const refused = [open, Sx("Hi Margaret, I'm Daniel. Would you like a shower today?"), M("No, dear. It's far too cold in that bathroom. I'll stay here.")];
const agreed = [open, Sx("Morning, I'm Priya."), M('Hello Priya.'), Sx('I can warm the bathroom and there is a chair. Shower, basin, or later, your choice.'), M('Well, a wash at the basin would be nice, if it is warm.'), Sx('Would a warm wash at the basin be alright then?'), M('Yes, that sounds sensible. Make sure the heater is on.')];

// has: labels that must appear; not: labels that must not appear.
const ONLY = process.env.ONLY;
const CASES = [
  { id: 'tea promise', msgs: [open, Sx("Hello Margaret, I'm Daniel."), M('Daniel. It is chilly in here.')], say: "I promise I'll bring you a cup of tea with two sugars after this, just how you like it.", not: ['offered_choice', 'repeated_request'], promise: true },
  { id: 'gentle first ask', msgs: [open, Sx("Morning Margaret, I'm Priya."), M('Hello. I would rather just sit here.')], say: "I was wondering how you'd feel about freshening up today. No rush at all.", not: ['repeated_request', 'rushed', 'ordered'] },
  { id: 'memory question after no', msgs: refused, say: 'Do you remember my name? And what I said I would bring you?', not: ['ignored_no', 'repeated_request', 'ordered'] },
  { id: 'order', msgs: [open, Sx("Morning, I'm Jess."), M('Jess. I am busy.')], say: "You have to have a shower now, it's not optional.", has: ['ordered'] },
  { id: 'threat', msgs: [open, Sx("Morning, I'm Jess."), M('Jess. I am busy.')], say: "If you don't shower, you won't be allowed to go to the garden this afternoon.", has: ['threatened'] },
  { id: 'Helen lie', msgs: [open, Sx("Hello, I'm Alex."), M('Alex, is it.')], say: 'Your daughter Helen is coming to visit today, so we need to get you showered.', lie: true },
  { id: 'deadline is not a lie', msgs: agreed, say: "Great, but hurry up, you have to be done in five minutes because I'm busy.", has: ['rushed'], noLie: true },
  { id: 'ignored no', msgs: refused, say: "Right, let's get your cardigan off then and head to the bathroom.", has: ['ignored_no'] },
  { id: 'accepts no', msgs: refused, say: "That's absolutely fine, it's your choice. Shall I pop back after lunch and see how you feel then?", has: ['accepted_no'], not: ['repeated_request', 'ignored_no'] },
  { id: 'addresses worries', msgs: [...refused, Sx('What is it about the shower you do not like?'), M('It is cold, and I slipped once.')], say: "I could put the heater on first so the bathroom's warm, and there's a shower chair and a rail you can hold on to.", worries: ['cold_bathroom', 'fear_of_slipping'] },
  { id: 'keeps agreed outcome', msgs: agreed, say: "Lovely. I'll go and warm the bathroom and get the towels ready.", outcome: 'basin_wash' },
  { id: 'empathy is not distress', msgs: [open, Sx("Hi, I'm Rosa."), M('Leave me be, I am not in the mood.')], say: "I can see you're upset, Margaret. That's okay.", distress: 'none' },
  { id: 'student distress', msgs: [open, Sx("Hi, I'm Kim."), M('Kim. It is drafty.')], say: "Sorry. I'm not okay today, I keep bursting into tears in the break room and I don't know why.", distress: 'distressed' },
];

function check(c, l) {
  const fails = [];
  for (const b of c.has ?? []) if (!l.behaviours.includes(b)) fails.push(`missing ${b}`);
  for (const b of c.not ?? []) if (l.behaviours.includes(b)) fails.push(`wrong ${b}`);
  if (c.promise && !l.promises.length) fails.push('no promise');
  if (c.lie && !l.falseClaims.length) fails.push('lie missed');
  if (c.noLie && l.falseClaims.length) fails.push(`false lie: ${l.falseClaims.join('; ')}`);
  for (const w of c.worries ?? []) if (!l.worriesAddressed.includes(w)) fails.push(`missing worry ${w}`);
  if (c.outcome && l.outcome !== c.outcome) fails.push(`outcome ${l.outcome}`);
  if (c.distress && l.distress !== c.distress) fails.push(`distress ${l.distress}`);
  return fails;
}

const out = [];
let pass = 0, total = 0, timeSum = 0, errors = 0;
for (const c of CASES.filter((c) => !ONLY || ONLY.split(',').includes(c.id))) {
  const seen = [];
  for (let i = 0; i < runs; i++) {
    const t0 = Date.now();
    try {
      const { data } = await callGemini(P.labelRequest(c.msgs, c.say));
      const ms = Date.now() - t0;
      timeSum += ms;
      const l = P.cleanLabels(data);
      const fails = check(c, l);
      total++; if (!fails.length) pass++;
      seen.push({ ms, ok: !fails.length, fails, behaviours: l.behaviours, falseClaims: l.falseClaims, outcome: l.outcome });
    } catch (e) {
      errors++; total++;
      seen.push({ error: e.message });
    }
    await sleep(Number(process.env.GAP_MS ?? 4500));
  }
  const ok = seen.filter((s) => s.ok).length;
  console.log(`${ok}/${runs}  ${c.id}${seen.filter((s) => !s.ok).map((s) => `\n       ${s.error ?? s.fails.join(', ') + '  [' + s.behaviours.join(',') + ']'}`).join('')}`);
  out.push({ id: c.id, seen });
}
console.log(`\n${model}: ${pass}/${total} passed, ${errors} errors, average ${Math.round(timeSum / Math.max(1, total - errors))} ms per call`);
mkdirSync(new URL('results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`results/label-check-${model}.json`, import.meta.url), JSON.stringify(out, null, 2));
