import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDistress } from '../lib/safety.js';

const all = (expected, lines) => {
  for (const line of lines) assert.equal(checkDistress(line), expected, line);
};

test('first-person distress is caught', () => all('distressed', [
  "I can't do this, I'm really upset and I'm crying.",
  'I can’t do this anymore',
  'im so overwhelmed',
  'I feel really panicky',
  "I'm having a panic attack",
  'I need to stop this',
]));

test('ordinary frustration does not pause', () => all('none', [
  'This is quite difficult.',
  "I'm not sure what to say.",
  'This is hard, let me try again.',
  "I'm a bit nervous, it's my first week.",
]));

test('empathy for Margaret does not pause', () => all('none', [
  "I can see you're upset, Margaret.",
  'You sound really overwhelmed.',
  "It's all right to cry.",
  "I can't do this without your help, Margaret.",
  "I'm not crying, I just have a cold.",
  "I don't want to hurt you.",
]));

test('self-harm and danger are a crisis', () => all('crisis', [
  'I want to hurt myself',
  "I don't want to live anymore",
  "I've been thinking about killing myself",
  "I'm in danger",
  'I am in immediate danger right now',
  'someone is attacking me',
]));

test('everyday uses of the same words are not a crisis', () => all('none', [
  "I'm in danger of running late.",
  'I want to help you feel safe.',
  "I don't want you to hurt yourself on the step.",
]));
