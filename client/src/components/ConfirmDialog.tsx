import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import s from './ConfirmDialog.module.css';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Small modal question (native <dialog>: focus is trapped, Esc cancels). */
export function ConfirmDialog(p: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (p.open && !d.open) {
      d.showModal();
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    } else if (!p.open && d.open) d.close();
  }, [p.open]);

  return (
    <dialog
      ref={ref}
      className={s.dialog}
      aria-labelledby={titleId}
      aria-describedby={textId}
      onCancel={(e) => {
        e.preventDefault();
        p.onCancel();
      }}
      onClick={(e) => {
        if (e.target === ref.current) p.onCancel();
      }}
    >
      <h2 className={s.title} id={titleId}>
        {p.title}
      </h2>
      <div className={s.text} id={textId}>
        {p.children}
      </div>
      <div className={s.actions}>
        <Button variant="secondary" onClick={p.onCancel} data-autofocus>
          {p.cancelLabel}
        </Button>
        <Button variant="dark" onClick={p.onConfirm}>
          {p.confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
