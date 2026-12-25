// npm run demo: the real page and server with the stand-in model. No key needed.
import { createApp } from '../server.js';
import { fakeModel } from './fake-model.js';

const port = Number(process.env.PORT) || 3000;
createApp({ callModel: fakeModel, log: (line) => console.log(`  ${line}`) }).listen(port, '127.0.0.1', () =>
  console.log(`DEMO with a stand-in model, not Gemini: http://localhost:${port}`));
