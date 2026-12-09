import { useEffect, useState } from 'react';

export type VoiceGroup = 'UK' | 'US' | 'AU' | 'Other';
export const VOICE_GROUPS: VoiceGroup[] = ['UK', 'US', 'AU', 'Other'];

export function voiceGroup(v: SpeechSynthesisVoice): VoiceGroup {
  const lang = v.lang.replace('_', '-').toLowerCase();
  if (lang === 'en-gb') return 'UK';
  if (lang === 'en-us') return 'US';
  if (lang === 'en-au') return 'AU';
  return 'Other';
}

const isEnglish = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith('en');

/** English voices; the list loads asynchronously in Chrome (voiceschanged). */
export function useEnglishVoices(): SpeechSynthesisVoice[] {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() =>
    supported ? speechSynthesis.getVoices().filter(isEnglish) : [],
  );
  useEffect(() => {
    if (!supported) return;
    const load = () => setVoices(speechSynthesis.getVoices().filter(isEnglish));
    load();
    speechSynthesis.addEventListener('voiceschanged', load);
    return () => speechSynthesis.removeEventListener('voiceschanged', load);
  }, [supported]);
  return voices;
}

/** Voice for a saved URI, else the first UK, then US, then any English voice. */
export function resolveVoice(voices: SpeechSynthesisVoice[], uri: string | null) {
  return (
    voices.find((v) => v.voiceURI === uri) ??
    voices.find((v) => voiceGroup(v) === 'UK') ??
    voices.find((v) => voiceGroup(v) === 'US') ??
    voices[0] ??
    null
  );
}

export function speak(
  text: string,
  opts: { voice: SpeechSynthesisVoice | null; rate: number; volume: number },
): SpeechSynthesisUtterance | null {
  if (!('speechSynthesis' in window)) return null;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  if (opts.voice) {
    u.voice = opts.voice;
    u.lang = opts.voice.lang;
  } else u.lang = 'en-GB';
  u.rate = opts.rate;
  u.volume = opts.volume;
  speechSynthesis.speak(u);
  return u;
}
