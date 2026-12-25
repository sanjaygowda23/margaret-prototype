import test from 'node:test';
import assert from 'node:assert/strict';
import { findQuote, checkFeedback } from '../lib/feedback.js';

const said = ["Good morning, I'm Priya. Is now a good time for a chat?", "That's all right. May I come back after lunch?"];

test('finds real quotes and returns the student’s own text', () => {
  assert.equal(findQuote('may i come back after lunch', said), 'May I come back after lunch?');
  assert.equal(findQuote('“I’m Priya”', said), "I'm Priya.");
});

test('rejects quotes that were changed, joined up or made up', () => {
  assert.equal(findQuote('May I come back after dinner', said), null);
  assert.equal(findQuote('a chat? That’s all right', said), null); // across two messages
  assert.equal(findQuote('', said), null);
  assert.equal(findQuote('come', said), null); // one word is not a quote
  assert.equal(findQuote('ay I come back', said), null); // part of a word
});

test('feedback never carries a quote that failed', () => {
  const area = { strength: 'Good.', strengthQuote: "I'm Priya", improvement: 'More.', improvementQuote: 'Get up now' };
  const { feedback, badQuotes } = checkFeedback({ communication: area, consent: area, dignity: area, tryNext: 'Hello?' }, said);
  assert.equal(feedback.areas.consent.strength.quote, "I'm Priya.");
  assert.equal(feedback.areas.consent.improvement.quote, null);
  assert.equal(badQuotes.length, 3);
});

test('incomplete feedback is an error, not a blank screen', () => {
  assert.throws(() => checkFeedback({ tryNext: 'Hello?' }, said));
});
