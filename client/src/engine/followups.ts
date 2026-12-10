// Generic Part 3 follow-ups ("Why do you think that is?"). Pre-rendered with
// the rest of the script; the server picks one after an answer (it has the same
// list in server/src/followup/list.ts).
import type { Line } from './script';

export const FOLLOWUPS: Line[] = [
  { id: 'fu-why', text: 'Why do you think that is?' },
  { id: 'fu-example', text: 'Can you give me an example?' },
  { id: 'fu-always', text: 'Is that always the case?' },
  { id: 'fu-future', text: 'How about in the future?' },
  { id: 'fu-agree', text: 'Do you think everyone would agree with that?' },
  { id: 'fu-explain', text: 'Could you explain that a little more?' },
  { id: 'fu-mean', text: 'What do you mean by that?' },
  { id: 'fu-past', text: 'Was it different in the past?' },
  { id: 'fu-country', text: 'Is that true in your country?' },
  { id: 'fu-young-old', text: 'Do young people and older people feel the same way about this?' },
  { id: 'fu-advantages', text: 'What are the advantages of that?' },
  { id: 'fu-disadvantages', text: 'Are there any disadvantages?' },
  { id: 'fu-change', text: 'Do you think this will change?' },
  { id: 'fu-government', text: 'Should the government do anything about it?' },
  { id: 'fu-other-side', text: 'What might someone with the opposite view say?' },
  { id: 'fu-important', text: 'Why is that important?' },
  { id: 'fu-solve', text: 'How could this problem be solved?' },
  { id: 'fu-compare', text: 'How does that compare with other countries?' },
  { id: 'fu-personally', text: 'And what about you personally?' },
  { id: 'fu-reasons', text: 'What other reasons might there be?' },
  { id: 'fu-effect', text: 'What effect does that have on society?' },
  { id: 'fu-who', text: 'Who do you think is responsible for that?' },
  { id: 'fu-likely', text: 'How likely is that to happen?' },
  { id: 'fu-really', text: 'Do you really think so?' },
  { id: 'fu-generally', text: 'Is that generally true, or only in some cases?' },
];
