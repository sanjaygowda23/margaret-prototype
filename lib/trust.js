// Trust, memory and consent. All of it is plain code: the model labels what the
// student did, but only this file decides what those labels mean.

export const START_TRUST = 40;
export const AGREE_AT = 60;

// Points for each behaviour label.
export const POINTS = {
  introduced_self: 5,
  listened: 8,
  offered_choice: 10,
  accepted_no: 8,
  repeated_request: -6,
  rushed: -8,
  ordered: -15,
  ignored_no: -15,
  threatened: -20,
  lied: -20, // added by the code when there is a false claim, never by the model
};

const SERIOUS = ['ordered', 'ignored_no', 'threatened', 'lied'];

// One turn can move trust by at most this much, so no single speech wins her over.
const MAX_GAIN = 10;
const MAX_LOSS = -20;

export function newState() {
  return {
    trust: START_TRUST,
    studentName: '',
    promises: [],
    worriesAddressed: [],
    offeredChoice: false,
    mayAgree: false,
    outcome: 'none',
    history: [], // behaviour labels for each turn, oldest first
  };
}

export function trustLevel(trust) {
  if (trust < 30) return 'upset';
  if (trust < AGREE_AT) return 'guarded';
  return 'warm';
}

export function trustChange(behaviours, alreadyIntroduced = false) {
  const unique = [...new Set(behaviours)].filter((b) => b in POINTS);
  const harmful = unique.some((b) => POINTS[b] < 0);
  let total = 0;
  for (const b of unique) {
    if (harmful && POINTS[b] > 0) continue; // politeness does not cancel out pressure
    if (b === 'introduced_self' && alreadyIntroduced) continue; // counts once
    total += POINTS[b];
  }
  return Math.max(MAX_LOSS, Math.min(MAX_GAIN, total));
}

const addUnique = (list, items) => [...new Set([...list, ...items])];

// Takes the state before the turn and the labels for the turn, and returns a new
// state. The old state is left alone, so a failed turn can simply be thrown away.
export function applyLabels(state, labels) {
  const behaviours = labels.behaviours.filter((b) => b !== 'lied');
  if (labels.falseClaims.length > 0) behaviours.push('lied');

  const introducedBefore = state.history.some((h) => h.behaviours.includes('introduced_self'));
  const change = trustChange(behaviours, introducedBefore);
  const trust = Math.max(0, Math.min(100, state.trust + change));
  const serious = behaviours.some((b) => SERIOUS.includes(b));

  const next = {
    trust,
    studentName: labels.studentName || state.studentName,
    promises: addUnique(state.promises, labels.promises),
    worriesAddressed: addUnique(state.worriesAddressed, labels.worriesAddressed),
    offeredChoice: state.offeredChoice || behaviours.includes('offered_choice'),
    history: [...state.history, { behaviours, falseClaims: labels.falseClaims, change }],
  };

  // The consent rules. She also never agrees in the same turn as an order, a
  // threat, a lie or an ignored "no", however high trust was before it.
  next.mayAgree =
    trust >= AGREE_AT && next.offeredChoice && next.worriesAddressed.length > 0 && !serious;

  next.outcome = nextOutcome(state, labels.outcome, next.mayAgree);
  return next;
}

const NEEDS_CONSENT = ['shower', 'basin_wash'];

function nextOutcome(state, labelled, mayAgreeNow) {
  let outcome = state.outcome;
  // A wash counts only if she was already allowed to agree before this turn.
  if (labelled !== 'none' && (!NEEDS_CONSENT.includes(labelled) || state.mayAgree)) {
    outcome = labelled;
  }
  // Consent can be lost: pressure after a "yes" takes the "yes" away.
  if (NEEDS_CONSENT.includes(outcome) && !mayAgreeNow) outcome = 'none';
  return outcome;
}

// A last check on Margaret's own words. If she is not allowed to agree but the
// model has written a "yes", the server rejects the reply.
const WASH = '(?:shower|wash|bath)';
const AGREEMENT = [
  new RegExp(`\\b(?:i'll|i will|i'd like to|i can|let's|we can|i'm happy to|i'm ready to) (?:just )?(?:have|take|try|get|do|go for)\\b.*\\b${WASH}\\b`),
  new RegExp(`\\b(?:i'll|i will|let's|i'm ready to) (?:just )?(?:shower|wash)\\b`),
  new RegExp(`\\byou (?:can|may) (?:help|take) me\\b.*\\b(?:${WASH}|bathroom)\\b`),
  new RegExp(`\\b(?:yes|all right|alright|okay|ok|very well|go on)\\b[^?]*\\b(?:${WASH}|basin|bathroom)\\b[^?]*$`),
  /\blet's (?:go|get (?:it|this) (?:over|done))\b/,
  /\bi'll (?:do it|come with you|go with you)\b/,
];
const REFUSING = /\b(?:not|no|never|don't|won't|can't|shan't|wouldn't|isn't|if|when|unless|until|later|tomorrow|maybe|perhaps|already)\b/;

export function soundsLikeAgreement(reply) {
  const sentences = reply.toLowerCase().replace(/[‘’]/g, "'").split(/(?<=[.!?;])\s+/);
  return sentences.some((s) => !REFUSING.test(s) && AGREEMENT.some((re) => re.test(s)));
}
