// Every line the examiner can say, with its id. Used by the TTS build script
// (server/scripts/tts-build.ts) and by the manifest test. Pure: takes the bank
// as an argument, so Node scripts can pass the JSON they read themselves.
import type { QuestionBank } from '@shared/index';
import { FOLLOWUPS } from './followups';
import { SCRIPT, type Line } from './script';

export function allLines(bank: QuestionBank): Line[] {
  const out = new Map<string, Line>();
  const add = (...lines: Line[]) =>
    lines.forEach((l) => {
      const prev = out.get(l.id);
      if (prev && prev.text !== l.text) {
        throw new Error(`Line id "${l.id}" is used for two texts: "${prev.text}" / "${l.text}"`);
      }
      out.set(l.id, l);
    });

  add(...SCRIPT.acks, SCRIPT.mmhm, SCRIPT.why, SCRIPT.whynot, SCRIPT.tellMore);
  add(...SCRIPT.greeting, SCRIPT.thanks, ...SCRIPT.part2Intro, ...SCRIPT.part2Start);
  add(...SCRIPT.part2Resume, ...SCRIPT.endFull, ...SCRIPT.endPart(1));
  add(...SCRIPT.endPart(2), ...SCRIPT.endPart(3));
  add(...bank.part1Intro);
  for (const t of bank.part1Topics) add(SCRIPT.topicIntro(t), ...t.questions);
  for (const c of bank.cueCards) {
    add(SCRIPT.part2Topic(c), ...c.roundOff, ...SCRIPT.part3Intro(c), ...SCRIPT.part3IntroOnly(c));
    for (const sub of c.part3) add(SCRIPT.subtopicIntro(c, sub), ...sub.questions);
  }
  add(...FOLLOWUPS);
  return [...out.values()];
}

/** FNV-1a (32-bit, hex) of the line text — tells when a rendered file is stale. */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export interface AudioManifest {
  version: 1;
  /** voiceId → how it was rendered */
  voices: Record<string, { label: string; model: string; voice: string }>;
  /** voiceId → lineId → file info */
  lines: Record<string, Record<string, { file: string; durationMs: number; hash: string }>>;
}
