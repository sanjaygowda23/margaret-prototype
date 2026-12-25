// The page: microphone in, voice out, and the four screens (start, talk,
// pause, feedback). All decisions about Margaret are made on the server.
//
// Voice in: the page records the student itself and the server turns the
// recording into text. It does not use Chrome's speech recognition, which can
// fail silently. A live meter shows whether the microphone is hearing anything.

const $ = (id) => document.getElementById(id);

const ECHO_GAP_MS = 350; // lets the speakers fall silent before the mic is allowed

let sessionId = null;
let mode = 'idle'; // idle, recording, hearing, thinking, speaking or stopped
let ended = false; // feedback shown or session locked: nothing left to lose
let outcome = 'none'; // how the wash was settled, from the last turn

// ---------- Server ----------

async function post(path, body = {}) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('The server cannot be reached. Check that it is still running, then try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

// ---------- Screen helpers ----------

function show(screen) {
  for (const id of ['start', 'talk', 'feedback']) $(id).hidden = id !== screen;
  window.scrollTo(0, 0);
}

const STATUS = {
  idle: () => (mic.ready ? 'Tap the button and talk to Margaret. It sends by itself when you pause.' : 'Type below to talk to Margaret.'),
  recording: () => 'Listening… pause for a moment when you have finished, or tap the button.',
  hearing: () => 'Turning your voice into text…',
  thinking: () => 'Margaret is thinking…',
  speaking: () => 'Margaret is speaking. The microphone is off.',
  stopped: () => '',
};

const BUTTON = {
  idle: 'Tap to speak',
  recording: 'Tap when finished',
  hearing: 'Sending…',
  thinking: 'Thinking…',
  speaking: 'Margaret is speaking',
  stopped: 'Tap to speak',
};

function setMode(next) {
  mode = next;
  $('status').textContent = STATUS[next]();
  const button = $('mic');
  // aria-disabled, not disabled: a disabled button drops keyboard focus to the
  // page every time Margaret speaks. Clicks are ignored by toggleRecording.
  button.setAttribute('aria-disabled', String(!mic.ready || !['idle', 'recording'].includes(next)));
  button.classList.toggle('recording', next === 'recording');
  button.classList.toggle('busy', ['hearing', 'thinking'].includes(next));
  $('margaret-face').classList.toggle('thinking', next === 'thinking');
  $('bar-face').classList.toggle('thinking', next === 'thinking');
  $('mic-label').textContent = mic.ready || next !== 'idle' ? BUTTON[next] : 'Microphone off';
  $('mic-time').hidden = next !== 'recording';
  $('type-form').querySelector('button').disabled = next !== 'idle';
  $('finish-button').disabled = next !== 'idle' || !document.querySelector('.student:not(.pending)');
}

// ---------- Margaret's face ----------

const MOOD_WORDS = { guarded: 'looks wary', warm: 'looks pleased to see you', upset: 'looks upset' };

// The drawing is placed inline (not as an <img>) so CSS can switch her
// expression. It goes in twice: the side panel (wide screens) and the top bar
// (phones). Each copy gets its own clip id, so hiding one never breaks the other.
const FACE_SLOTS = () => [$('margaret-face').querySelector('.face-art'), $('bar-face')];
fetch('margaret.svg')
  .then((r) => (r.ok ? r.text() : ''))
  .then((svg) => {
    if (!svg) return;
    const clean = svg.replace(/ role="img"| aria-label="[^"]*"/g, '');
    FACE_SLOTS().forEach((slot, i) => { slot.innerHTML = clean.replaceAll('m-circle', `m-circle-${i}`); });
  })
  .catch(() => {});

function setMood(mood) {
  if (!MOOD_WORDS[mood]) return;
  const face = $('margaret-face');
  if (face.dataset.mood === mood) return;
  face.dataset.mood = mood;
  $('bar-face').dataset.mood = mood;
  $('face-caption').textContent = `Margaret ${MOOD_WORDS[mood]}.`;
}

function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function addMessage(who, text) {
  const item = document.createElement('li');
  item.className = who;
  const label = document.createElement('span');
  label.className = 'who';
  label.textContent = who === 'student' ? 'You: ' : 'Margaret: ';
  item.append(label, text);
  $('messages').append(item);
  item.scrollIntoView({ block: 'end' });
  return item;
}

// ---------- Voice out ----------

const FEMALE = /female|hazel|susan|libby|sonia|maisie|natasha|catherine|zira|aria|jenny|heera|neerja|samantha|karen|moira|fiona|tessa/i;

function pickVoice(role) {
  const english = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
  const british = english.filter((v) => /^en[-_](GB|AU)/i.test(v.lang));
  const ordered = [...british.filter((v) => FEMALE.test(v.name)), ...english.filter((v) => FEMALE.test(v.name)), ...british, ...english];
  const margaret = ordered[0];
  if (role === 'margaret') return margaret;
  // The paused screen must not sound like Margaret.
  return english.find((v) => v !== margaret && !FEMALE.test(v.name)) || english.find((v) => v !== margaret) || margaret;
}

// Speaks, and resolves when the speech is over (or cannot be played).
function speak(text, role) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    speechSynthesis.cancel();
    const speech = new SpeechSynthesisUtterance(text);
    const voice = pickVoice(role);
    if (voice) {
      speech.voice = voice;
      speech.lang = voice.lang;
    }
    speech.rate = role === 'margaret' ? 0.88 : 1;
    speech.pitch = role === 'margaret' ? 0.9 : 1.1;
    // Chrome sometimes never reports the end, so do not wait forever.
    const limit = setTimeout(() => { speechSynthesis.cancel(); resolve(); }, 5000 + text.length * 130);
    speech.onend = speech.onerror = () => { clearTimeout(limit); resolve(); };
    speechSynthesis.speak(speech);
  });
}

async function margaretSays(text) {
  stopListening();
  setMode('speaking');
  addMessage('margaret', text);
  await speak(text, 'margaret');
  await new Promise((r) => setTimeout(r, ECHO_GAP_MS));
  if (mode === 'speaking') setMode('idle');
}

// ---------- Voice in ----------

const SPEECH_LEVEL = 0.025; // loudness that counts as speech, 0 to 1
const END_SILENCE_MS = 1600; // a pause this long after speaking sends the recording
const NO_SOUND_HINT_MS = 5000; // warn if nothing loud enough has been heard by now
const NO_SOUND_STOP_MS = 9000; // and give up here
const MAX_RECORDING_MS = 60_000;

// The microphone is opened once, when Start is pressed, so tapping the button
// later starts recording at once with no permission prompt in between.
const mic = { ready: false, stream: null, analyser: null, samples: null, type: '' };
let take = null; // the recording in progress

const MIC_ERRORS = {
  NotAllowedError: 'The microphone is blocked. Click the icon at the left of Chrome’s address bar, allow the microphone, then reload the page. You can type below meanwhile.',
  NotFoundError: 'No microphone was found. Plug one in and reload the page, or type below.',
  NotReadableError: 'Another app is using the microphone. Close it and reload the page, or type below.',
};

function recordingType() {
  const wanted = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return wanted.find((t) => window.MediaRecorder?.isTypeSupported(t)) ?? '';
}

async function openMic() {
  if (mic.ready) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    notice('This browser cannot record from the microphone. Use Chrome, or type below.');
    return;
  }
  try {
    mic.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    notice(MIC_ERRORS[err.name] || 'The microphone could not be opened. Reload the page to try again, or type below.');
    return;
  }
  const context = new AudioContext();
  await context.resume();
  mic.analyser = context.createAnalyser();
  mic.analyser.fftSize = 1024;
  mic.samples = new Float32Array(mic.analyser.fftSize);
  context.createMediaStreamSource(mic.stream).connect(mic.analyser);
  mic.type = recordingType();
  mic.ready = true;
}

// Loudness right now, 0 to 1.
function level() {
  mic.analyser.getFloatTimeDomainData(mic.samples);
  let sum = 0;
  for (const s of mic.samples) sum += s * s;
  return Math.sqrt(sum / mic.samples.length);
}

function startRecording() {
  if (!mic.ready || mode !== 'idle') return;
  notice();
  const recorder = new MediaRecorder(mic.stream, mic.type ? { mimeType: mic.type, audioBitsPerSecond: 32_000 } : undefined);
  const current = { recorder, chunks: [], startedAt: performance.now(), lastSpeech: 0, spoke: false, discard: false, hinted: false };
  take = current;
  recorder.ondataavailable = (event) => { if (event.data.size) current.chunks.push(event.data); };
  recorder.onstop = () => recordingStopped(current);
  recorder.start(250);
  setMode('recording');
  watch(current);
}

// Runs every frame while recording: moves the meter, and decides when to stop.
function watch(current) {
  if (take !== current) return;
  const now = performance.now();
  const loud = level();
  const elapsed = now - current.startedAt;
  if (loud > SPEECH_LEVEL) {
    current.spoke = true;
    current.lastSpeech = now;
  }
  $('mic').style.setProperty('--level', Math.min(1, loud / 0.15).toFixed(3));
  const seconds = Math.floor(elapsed / 1000);
  $('mic-time').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  if (!current.spoke && elapsed > NO_SOUND_HINT_MS && !current.hinted) {
    current.hinted = true;
    notice('The microphone is not picking up any sound. Check it is not muted, and that Chrome is using the right one (the icon at the left of the address bar).');
  }
  const finished =
    (current.spoke && now - current.lastSpeech > END_SILENCE_MS) ||
    (!current.spoke && elapsed > NO_SOUND_STOP_MS) ||
    elapsed > MAX_RECORDING_MS;
  if (finished) return stopRecording();
  requestAnimationFrame(() => watch(current));
}

// Stops and sends what was recorded.
function stopRecording() {
  if (take?.recorder.state === 'recording') take.recorder.stop();
}

// Stops and throws the recording away (Margaret is about to speak, or a pause).
function stopListening() {
  if (!take) return;
  take.discard = true;
  if (take.recorder.state === 'recording') take.recorder.stop();
  take = null;
}

async function recordingStopped(current) {
  if (take === current) take = null;
  $('mic').style.setProperty('--level', 0);
  if (current.discard) return;
  if (!current.spoke) {
    setMode('idle');
    if ($('notice').hidden) notice('No sound reached the microphone. Check it is not muted, then try again, or type below.');
    return;
  }

  setMode('hearing');
  const session = sessionId;
  let text;
  try {
    const blob = new Blob(current.chunks, { type: current.recorder.mimeType || mic.type });
    const result = await post('/api/hear', { sessionId, audio: await toBase64(blob), mimeType: blob.type });
    text = result.text;
  } catch (err) {
    if (sessionId !== session) return; // the student has gone back to the start
    setMode('idle');
    notice(`${err.message} You can also type below.`);
    return;
  }
  if (sessionId !== session) return;
  setMode('idle');
  if (!text) {
    notice('Your voice was recorded, but no words could be made out. Try again a little closer to the microphone, or type below.');
    return;
  }
  takeTurn(text);
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('The recording could not be read.'));
    reader.readAsDataURL(blob);
  });
}

function toggleRecording() {
  if (mode === 'idle') startRecording();
  else if (mode === 'recording') stopRecording();
}

// Escape throws the recording away without sending it.
function cancelRecording() {
  if (mode !== 'recording') return;
  stopListening();
  $('mic').style.setProperty('--level', 0);
  setMode('idle');
  $('status').textContent = 'Recording cancelled. Nothing was sent.';
}

// ---------- The conversation ----------

async function takeTurn(text) {
  if (mode !== 'idle') return;
  notice();
  setMode('thinking');
  const mine = addMessage('student', text);
  mine.classList.add('pending');

  const session = sessionId;
  let result;
  try {
    result = await post('/api/turn', { sessionId, text });
  } catch (err) {
    if (sessionId !== session) return; // the student has gone back to the start
    // Nothing was saved on the server, so give the words back for another try.
    mine.remove();
    $('type-input').value = text;
    setMode('idle');
    notice(`${err.message} Your words are in the box below, ready to send again.`);
    $('type-input').focus();
    return;
  }

  if (sessionId !== session) return;
  $('type-input').value = '';
  if (result.status !== 'active') {
    mine.remove(); // what the student said about themselves is not kept on screen
    return showPause(result.status);
  }
  mine.classList.remove('pending');
  outcome = result.outcome ?? outcome;
  setMood(result.mood);
  await margaretSays(result.reply);
  if (result.outcome !== 'none' && mode === 'idle') {
    $('status').textContent = 'This could be a natural place to finish. You can also keep talking.';
  }
}

// ---------- Pause ----------

const PAUSE_TEXT = {
  paused: {
    title: 'The role-play is paused',
    text: 'This is not Margaret speaking. It sounds as though this has become hard for you, and that matters more than the exercise. Please talk to your trainer. You do not have to carry on.',
    help: 'If you are in danger or thinking about harming yourself, contact your local emergency number now.',
  },
  locked: {
    title: 'The role-play has stopped',
    text: 'This is not Margaret speaking. Your safety comes first. If you are in danger, or might harm yourself, call your local emergency number now.',
    help: 'Please also find your trainer, or someone else you trust, and tell them straight away. You do not have to deal with this alone.',
  },
};

function showPause(status) {
  stopListening();
  setMode('stopped');
  const words = PAUSE_TEXT[status];
  $('pause-title').textContent = words.title;
  $('pause-text').textContent = words.text;
  $('pause-help').textContent = words.help;
  $('pause-actions').hidden = status === 'locked';
  if (status === 'locked') ended = true;
  $('pause-error').textContent = '';
  $('pause-screen').showModal();
  $('pause-title').focus();
  speak(`${words.title}. ${words.text} ${words.help}`, 'trainer');
}

// Escape must not close the paused screen by accident.
$('pause-screen').addEventListener('cancel', (event) => event.preventDefault());
$('pause-screen').addEventListener('keydown', (event) => { if (event.key === 'Escape') event.preventDefault(); });

$('resume-button').addEventListener('click', async () => {
  try {
    await post('/api/resume', { sessionId });
    speechSynthesis?.cancel();
    $('pause-screen').close();
    setMode('idle');
    $('status').textContent = 'You are back in Margaret’s room. Carry on when you are ready.';
  } catch (err) {
    $('pause-error').textContent = err.message;
  }
});

// ---------- Feedback ----------

const AREA_NAMES = { communication: 'Communication', consent: 'Consent', dignity: 'Dignity' };

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function point(title, { text, quote }) {
  const box = element('div');
  box.append(element('h3', title), element('p', text));
  if (quote) box.append(element('blockquote', `You said: “${quote}”`));
  return box;
}

const OUTCOME_TEXT = {
  none: 'The conversation ended before the wash was settled. That is fine: what matters is how you spoke with her.',
  shower: 'Margaret agreed to a shower, in her own words.',
  basin_wash: 'Margaret agreed to a warm wash at the basin, in her own words.',
  later: 'You agreed to come back later. A respectful “not today” is a good result.',
  refused: 'Margaret said no, and you accepted it. That is a good result.',
};

function showFeedback({ areas, tryNext }) {
  $('feedback-outcome').textContent = OUTCOME_TEXT[outcome] ?? '';
  speechSynthesis?.cancel();
  $('feedback-areas').replaceChildren(
    ...Object.entries(AREA_NAMES).map(([key, name]) => {
      const section = element('section', '', 'area');
      section.append(element('h2', name), point('What went well', areas[key].strength), point('What to work on', areas[key].improvement));
      return section;
    }),
  );
  $('try-next').textContent = `“${tryNext.replace(/^["“]|["”]$/g, '')}”`;
  if ($('pause-screen').open) $('pause-screen').close();
  setMode('stopped');
  ended = true;
  show('feedback');
  $('feedback').querySelector('h1').focus();
}

async function finish(button, onError) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Writing your feedback…';
  const session = sessionId;
  try {
    const { feedback } = await post('/api/feedback', { sessionId });
    if (sessionId === session) showFeedback(feedback);
  } catch (err) {
    if (sessionId !== session) return;
    onError(err.message);
  } finally {
    button.textContent = label;
    button.disabled = false;
  }
}

$('finish-button').addEventListener('click', async () => {
  notice();
  setMode('thinking');
  $('status').textContent = '';
  await finish($('finish-button'), (message) => { setMode('idle'); notice(message); });
});
$('pause-finish-button').addEventListener('click', () =>
  finish($('pause-finish-button'), (message) => { $('pause-error').textContent = message; }));

// ---------- Start ----------

async function start() {
  $('start-error').textContent = '';
  const button = this instanceof HTMLButtonElement ? this : $('start-button');
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Starting…';
  try {
    await openMic(); // asks for the microphone now, on this click
    const result = await post('/api/start');
    sessionId = result.sessionId;
    ended = false;
    outcome = 'none';
    setMood('guarded');
    $('messages').replaceChildren();
    $('type-input').value = '';
    show('talk');
    // Keyboard and screen-reader users land on the main control, not the page top.
    (mic.ready ? $('mic') : $('type-input')).focus({ preventScroll: true });
    await margaretSays(result.reply);
  } catch (err) {
    show('start');
    $('start-error').textContent = err.message;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

// ---------- Back to the start page ----------

function goHome() {
  const inProgress = !ended && (document.querySelector('.student:not(.pending)') || ['recording', 'hearing', 'thinking'].includes(mode));
  if (inProgress && !window.confirm('Leave this conversation and go back to the start page?\n\nIt is not saved anywhere, so it will be lost.')) return;
  stopListening();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if ($('pause-screen').open) $('pause-screen').close();
  sessionId = null; // anything still on its way for the old session is ignored
  ended = true;
  setMode('stopped');
  notice();
  show('start');
  $('start-button').focus();
}

document.querySelectorAll('.home-link').forEach((button) => button.addEventListener('click', goHome));
$('home-button').addEventListener('click', goHome);
$('start-button').addEventListener('click', start);
$('again-button').addEventListener('click', start);
$('mic').addEventListener('click', toggleRecording);

// The space bar works the button too, except while typing. Escape cancels.
document.addEventListener('keydown', (event) => {
  if ($('talk').hidden || $('pause-screen').open) return;
  if (event.key === 'Escape') return cancelRecording();
  if (event.code !== 'Space' || event.repeat) return;
  if (event.target.closest('input, textarea, button')) return;
  event.preventDefault();
  toggleRecording();
});

// Sessions are not saved anywhere, so leaving mid-conversation loses it.
window.addEventListener('beforeunload', (event) => {
  if (!ended && document.querySelector('.student:not(.pending)')) event.preventDefault();
});

$('type-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('type-input').value.trim();
  if (text) takeTurn(text);
});

// Chrome loads its voices late; asking early means they are ready in time.
if ('speechSynthesis' in window) speechSynthesis.getVoices();
