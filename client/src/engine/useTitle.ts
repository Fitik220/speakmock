import { useEffect } from 'react';

export const APP_TITLE = 'SpeakMock — IELTS Speaking Mock Test';

/** The browser tab title for a screen. */
export function useTitle(title?: string) {
  useEffect(() => {
    document.title = title ? `${title} — SpeakMock` : APP_TITLE;
  }, [title]);
}
