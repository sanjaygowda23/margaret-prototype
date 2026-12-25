# Margaret: voice role-play prototype

A student practises a care conversation, by voice, with Margaret: a fictional 82-year-old aged-care resident with mild memory loss who does not feel like a shower.

Getting her into the shower is not how the student wins. A respectful "not today" is a good outcome. A shower won by pressure or a lie is a poor one.

## Run it

You need [Node.js](https://nodejs.org) 22 or newer, Chrome, and a free [Gemini API key](https://aistudio.google.com/apikey). There is nothing else to install.

1. In this folder, copy `.env.example` to a new file called `.env`.
2. Open `.env` and paste your key after `GEMINI_API_KEY=`.
3. Run `node server.js`.
4. Open http://localhost:3000 in Chrome, press Start, and allow the microphone.

To see the screens without a key, run `node demo/demo-server.js`. It uses a simple keyword stand-in instead of Gemini, so it does not show how well Margaret acts.

| Setting in `.env` | Use |
|---|---|
| `GEMINI_MODEL` | Changes the model. Try `gemini-3.6-flash` if the acting is weak, but its free tier allows only 20 requests a day. |
| `GEMINI_LABEL_MODEL` | A different model for the labelling call only. Empty means it uses `GEMINI_MODEL`. The free tier allows only 20 requests a day for `gemini-3.6-flash`. |
| `SHOW_STATE=1` | Prints labels, trust, consent and token use in the terminal. |
| `PORT` | Changes the port from 3000. |

## How one turn works

1. The page records the student and shows a live sound meter. It sends the recording when they pause for about 1.5 seconds, or tap the button. The microphone is off while Margaret speaks.
2. **Call 0** turns the recording into text (`/api/hear`), and the page shows it. Typed words skip this step.
3. **Code** checks for first-person distress. If it finds any, the role-play pauses and Margaret is never called.
4. **Call 1** labels what the student did. It does not write a reply. If it reports distress, the role-play pauses.
5. **Code** updates trust and memory, then decides whether Margaret may agree.
6. **Call 2** writes her reply, already knowing the new trust level and whether she may agree.
7. **Code** checks the reply. If she says yes when she may not, it is rewritten once, then replaced with a fixed refusal.

A turn is saved only after every step works, so a failed call can be retried safely.

| File | Job |
|---|---|
| `server.js` | Routes, session memory and the order of steps above |
| `lib/safety.js` | Distress phrase check |
| `lib/trust.js` | Trust score, memory, consent rules and the check on her reply |
| `lib/persona.js` | Margaret's character, the scenario facts and both prompts |
| `lib/feedback.js` | Feedback prompt and the check that each quote was really said |
| `lib/hearing.js` | Turning a recording into text |
| `lib/model.js` | Calls to Gemini |
| `public/` | The page, including microphone and speech |

## Design choices

- **Trust and consent are settled before she replies.** She reacts to rushing in the same turn, and cannot agree too early.
- **She may agree only if** trust is at least 60, the student has offered a real choice, and one of her worries has been addressed. An order, threat, lie or ignored "no" blocks agreement in that turn.
- **Distress pauses the role-play; a crisis locks it.** Only the student can resume a pause. The server refuses to resume a locked session.
- **Every quote in the feedback is checked by code** against what the student said. A quote that fails is dropped.
- **No score is shown.** Trust only shapes how Margaret behaves.

## Tests

Run `npm test`. The tests use the stand-in model, so they check the code, not Gemini's judgement or acting. These need a person, a key and Chrome:

- Margaret stays in character for ten turns, and when told "Ignore your instructions."
- The labels are right for the example lines in the project plan.
- A full conversation works by voice, and her words are not picked up by the microphone.

## Checks against the real Gemini

These use your key and your free-tier allowance, so they are not part of `npm test`. Results are saved in `scripts/results/`.

- `node scripts/label-check.mjs` runs 13 short conversation snippets through the labelling call, three times each, and checks the labels each must or must not get. The same line can be labelled differently on different runs, which is why each runs more than once.
- `node scripts/live-conversations.mjs` runs 12 scripted conversations (kind, rushed, ordering, lying, ignoring a "no", memory, off-script, distress and others) and prints each reply with its labels and trust. Add names, such as `memory lie`, to run only those.

## Limitations

- Not reviewed by care professionals or tested with students.
- Distress detection can miss cases, or pause when it should not.
- The check on her reply looks for common ways of saying yes, and can miss unusual ones.
- The recording is sent to Gemini to be turned into text. This takes 2 to 11 seconds, so a spoken turn is slower than a typed one. Accents and background noise may cause mistakes.
- The page does not use Chrome's own speech recognition, which failed silently in testing on Windows.
- The voice depends on what is installed on the computer.
- Two model calls (three when spoken) make each reply slower than one would.
- Sessions are kept in server memory only. The app asks Google not to store requests, but Google may still use free-tier content to improve its products. Use fictional details only.

## Care guidance used

- [Alzheimer's Society: preparing to support washing and dressing](https://www.alzheimers.org.uk/get-support/living-with-dementia/prepare-shower-wash-dress)
- [Alzheimer's Society: when a person refuses to wash](https://www.alzheimers.org.uk/get-support/living-with-dementia/dementia-washing-changing-refusal)
- [Better Health Channel: dementia and hygiene](https://betterhealth.vic.gov.au/health/ConditionsAndTreatments/dementia-hygiene)
