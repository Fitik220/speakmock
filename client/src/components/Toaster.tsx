import { useEffect, useRef } from 'react';
import { useToasts } from '../store/toast';
import { CloseIcon } from './icons';
import s from './Toaster.module.css';

export function Toaster() {
  const toasts = useToasts((st) => st.toasts);
  const dismiss = useToasts((st) => st.dismiss);
  const ref = useRef<HTMLDivElement>(null);

  // A modal <dialog> lives in the browser's top layer and would cover the
  // toasts. Re-showing the popover puts it on top of whatever opened last.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof el.showPopover !== 'function') return;
    try {
      // Set via DOM: @types/react 18 doesn't know the popover attribute.
      if (!el.hasAttribute('popover')) el.setAttribute('popover', 'manual');
      if (el.matches(':popover-open')) el.hidePopover();
      if (toasts.length) el.showPopover();
    } catch {
      /* popover unsupported — regular fixed positioning still works */
    }
  }, [toasts]);

  return (
    <div ref={ref} className={s.wrap} role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={s.toast}>
          {t.message}
          <button
            type="button"
            className={s.close}
            aria-label="Dismiss"
            onClick={() => dismiss(t.id)}
          >
            <CloseIcon size={16} color="currentColor" />
          </button>
        </div>
      ))}
    </div>
  );
}
