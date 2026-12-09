import { retryMic } from '../audio/micManager';
import { Button } from './Button';
import { LockIcon, MicOffIcon } from './icons';
import s from './MicBlocked.module.css';

type BrowserId = 'chrome' | 'safari' | 'edge';

function detectBrowser(): BrowserId | null {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'edge';
  if (/Chrome\/|CriOS\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua)) return 'safari';
  return null;
}

const GUIDES: { id: BrowserId; name: string; steps: string[] }[] = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    steps: [
      'Click the icon to the left of the address bar (site settings).',
      'Find “Microphone” and switch it to “Allow”.',
      'Reload this page.',
    ],
  },
  {
    id: 'safari',
    name: 'Safari',
    steps: [
      'Mac: open Safari → Settings → Websites → Microphone.',
      'Set this website to “Allow” (or “Ask”).',
      'iPhone/iPad: tap “aA” in the address bar → Website Settings → Microphone → Allow.',
      'Reload this page.',
    ],
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    steps: [
      'Click the lock icon in the address bar.',
      'Open “Permissions for this site” and set Microphone to “Allow”.',
      'Reload this page.',
    ],
  },
];

export function MicBlocked({
  reason,
  variant,
}: {
  reason: 'denied' | 'unsupported';
  variant: 'page' | 'panel';
}) {
  const current = detectBrowser();
  const ordered = [...GUIDES].sort((a, b) => Number(b.id === current) - Number(a.id === current));

  if (reason === 'unsupported') {
    return (
      <div className={`${s.box} ${variant === 'page' ? s.page : ''}`} role="alert">
        <div className={s.head}>
          <span className={s.icon}>
            <MicOffIcon />
          </span>
          <div>
            <h2 className={s.title}>This browser can't record audio</h2>
            <p className={s.text}>
              Open SpeakMock in the latest Chrome, Edge or Safari. The page must be opened over
              https (or localhost).
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`${s.box} ${variant === 'page' ? s.page : ''}`} role="alert">
      <div className={s.head}>
        <span className={s.icon}>
          <LockIcon />
        </span>
        <div>
          <h2 className={s.title}>Microphone access is blocked</h2>
          <p className={s.text}>
            The test needs your microphone to record answers. Allow it in your browser, then try
            again.
          </p>
        </div>
      </div>
      <div className={s.browsers}>
        {ordered.map((g) => (
          <details key={g.id} className={s.browser} open={g.id === (current ?? 'chrome')}>
            <summary className={s.summary}>
              {g.name}
              {g.id === current && <span className={s.yours}>Your browser</span>}
            </summary>
            <ol className={s.steps}>
              {g.steps.map((st) => (
                <li key={st}>{st}</li>
              ))}
            </ol>
          </details>
        ))}
      </div>
      <span className={s.note}>
        Still blocked? Check that the system allows the browser to use the microphone (macOS: System
        Settings → Privacy &amp; Security → Microphone; Windows: Settings → Privacy &amp; security →
        Microphone).
      </span>
      <div className={s.actions}>
        <Button variant="primary" onClick={retryMic}>
          Try again
        </Button>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      </div>
    </div>
  );
}
