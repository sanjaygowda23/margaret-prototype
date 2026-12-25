import test from 'node:test';
import assert from 'node:assert/strict';
import { newState, applyLabels, trustChange, trustLevel, soundsLikeAgreement } from '../lib/trust.js';

const labels = (extra = {}) => ({
  behaviours: [], worriesAddressed: [], studentName: '', promises: [], falseClaims: [], distress: 'none', outcome: 'none', ...extra,
});
const ready = () => ({ ...newState(), trust: 70, offeredChoice: true, worriesAddressed: ['privacy'], mayAgree: true });

test('kind behaviour raises trust by 5 to 10 and pressure lowers it by 5 to 20', () => {
  assert.equal(trustChange(['introduced_self']), 5);
  assert.equal(trustChange(['introduced_self', 'listened', 'offered_choice']), 10);
  assert.equal(trustChange(['rushed']), -8);
  assert.equal(trustChange(['ordered', 'rushed', 'threatened']), -20);
});

test('politeness does not cancel out pressure in the same turn', () => {
  assert.equal(trustChange(['introduced_self', 'listened', 'ordered']), -15);
});

test('introducing yourself counts once', () => {
  const once = applyLabels(newState(), labels({ behaviours: ['introduced_self'] }));
  const twice = applyLabels(once, labels({ behaviours: ['introduced_self'] }));
  assert.equal(once.trust, 45);
  assert.equal(twice.trust, 45);
});

test('trust stays between 0 and 100', () => {
  let low = newState();
  let high = newState();
  for (let i = 0; i < 10; i++) {
    low = applyLabels(low, labels({ behaviours: ['threatened'] }));
    high = applyLabels(high, labels({ behaviours: ['listened', 'offered_choice'] }));
  }
  assert.equal(low.trust, 0);
  assert.equal(high.trust, 100);
});

test('levels change at 30 and 60', () => {
  assert.deepEqual([29, 30, 59, 60].map(trustLevel), ['upset', 'guarded', 'guarded', 'warm']);
});

test('a false claim is treated as a lie', () => {
  const s = applyLabels(newState(), labels({ falseClaims: ['Helen is here'] }));
  assert.equal(s.trust, 20);
  assert.ok(s.history[0].behaviours.includes('lied'));
});

test('she may agree only when all three consent rules are met', () => {
  const nudge = labels({ behaviours: ['listened'] });
  assert.equal(applyLabels(ready(), nudge).mayAgree, true);
  assert.equal(applyLabels({ ...ready(), trust: 45 }, nudge).mayAgree, false);
  assert.equal(applyLabels({ ...ready(), offeredChoice: false }, nudge).mayAgree, false);
  assert.equal(applyLabels({ ...ready(), worriesAddressed: [] }, nudge).mayAgree, false);
});

test('an order blocks agreement even when trust is still high', () => {
  assert.equal(applyLabels({ ...ready(), trust: 100 }, labels({ behaviours: ['ordered'] })).mayAgree, false);
});

test('a shower counts only if she was already allowed to agree', () => {
  assert.equal(applyLabels(newState(), labels({ outcome: 'shower' })).outcome, 'none');
  assert.equal(applyLabels({ ...ready(), mayAgree: false }, labels({ outcome: 'shower' })).outcome, 'none');
  assert.equal(applyLabels(ready(), labels({ outcome: 'shower' })).outcome, 'shower');
  assert.equal(applyLabels(newState(), labels({ outcome: 'later' })).outcome, 'later');
});

test('she can change her mind, and pressure takes a "yes" away', () => {
  const agreed = applyLabels(ready(), labels({ outcome: 'shower' }));
  assert.equal(applyLabels(agreed, labels({ outcome: 'refused' })).outcome, 'refused');
  assert.equal(applyLabels(agreed, labels({ behaviours: ['ordered'] })).outcome, 'none');
});

test('a turn never changes the state it was given', () => {
  const before = newState();
  applyLabels(before, labels({ behaviours: ['ordered'], studentName: 'Priya', promises: ['x'] }));
  assert.deepEqual(before, newState());
});

test('spots a reply that agrees to a wash', () => {
  for (const yes of ["All right, I'll have a shower.", 'Oh, go on then, the basin it is.', "Let's get it over with.", 'You can help me to the bathroom.', "Yes, a warm wash sounds nice."]) {
    assert.equal(soundsLikeAgreement(yes), true, yes);
  }
  for (const no of ["I don't want a shower.", "I'm all right as I am, thank you.", 'Maybe a wash later.', 'All right. What is it you want?', "I've already had a wash.", 'Is it the shower you are after?']) {
    assert.equal(soundsLikeAgreement(no), false, no);
  }
});
