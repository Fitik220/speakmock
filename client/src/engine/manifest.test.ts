/// <reference types="node" />
// Every line the examiner can say must have up-to-date audio in every voice.
// Fix a failure with: npm run tts:build -w server
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bank } from './plan';
import { allLines, textHash, type AudioManifest } from './lines';

const AUDIO = join(__dirname, '../../public/audio');
const manifest = JSON.parse(readFileSync(join(AUDIO, 'manifest.json'), 'utf8')) as AudioManifest;
const lines = allLines(bank);

describe('examiner audio manifest', () => {
  it('has the male and female examiner voices', () => {
    expect(Object.keys(manifest.voices).sort()).toEqual(['emily', 'harry']);
  });

  for (const voiceId of ['harry', 'emily']) {
    it(`${voiceId}: every line has audio for its current text`, () => {
      const have = manifest.lines[voiceId] ?? {};
      const missing = lines.filter((l) => !have[l.id]).map((l) => l.id);
      const stale = lines.filter((l) => have[l.id] && have[l.id].hash !== textHash(l.text));
      expect(missing, 'lines without audio').toEqual([]);
      expect(
        stale.map((l) => l.id),
        'audio rendered for an older text',
      ).toEqual([]);
      for (const l of lines) {
        const file = join(AUDIO, have[l.id].file);
        expect(existsSync(file), file).toBe(true);
        expect(statSync(file).size, file).toBeGreaterThan(1000);
        expect(have[l.id].durationMs).toBeGreaterThan(200);
      }
    });
  }
});
