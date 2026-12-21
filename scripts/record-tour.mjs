// Records the town tour voice with Kokoro (Apache 2.0), a speech model that runs on this computer.
// Only needed after changing LINES_SPOKEN. In an empty folder outside the repo: npm i kokoro-js@1.2.1
// Then: node scripts/record-tour.mjs <that folder> [voice]      (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [dir, voice = 'bf_emma', only] = process.argv.slice(2);
const from = createRequire(path.resolve(dir, 'package.json'));
const { KokoroTTS } = await import(pathToFileURL(from.resolve('kokoro-js')).href);
const { LINES_SPOKEN } = await import('../web/src/town/script.ts');
const out = path.resolve(import.meta.dirname, '../web/src/town/voice');
fs.mkdirSync(out, { recursive: true });
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
for (const [name, text] of Object.entries(LINES_SPOKEN)) {
  if (only && only !== name) continue;
  const wav = path.join(path.resolve(dir), `${name}.wav`);
  await (await tts.generate(text.replace(/\b(NDR|AI)\b/g, (s) => s.split('').join('. ') + '.'), { voice, speed: 0.96 })).save(wav);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-af', 'loudnorm=I=-16:TP=-1.5', '-ar', '44100', '-ac', '1', '-b:a', '80k', path.join(out, `${name}.mp3`)]);
  console.log(name);
}
if (!only) fs.writeFileSync(path.join(out, 'lines.json'), JSON.stringify({ voice, lines: LINES_SPOKEN }, null, 2) + '\n');
