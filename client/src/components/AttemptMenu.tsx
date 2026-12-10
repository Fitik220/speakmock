import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import s from './AttemptMenu.module.css';

/** "⋯" on Results. One action so far: delete this attempt. */
export function AttemptMenu({ onDelete, busy }: { onDelete: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const item = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    item.current?.focus();
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div
      ref={wrap}
      className={s.wrap}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === 'Tab') setOpen(false);
        if (e.key !== 'Escape') return;
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        className={s.button}
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen(!open)}
      >
        {busy ? <span className="spinner" aria-hidden="true" /> : '⋯'}
      </button>
      {open && (
        <div className={s.menu} role="menu">
          <button
            ref={item}
            type="button"
            role="menuitem"
            className={s.item}
            onClick={() => {
              setOpen(false);
              setConfirm(true);
            }}
          >
            Delete this attempt
          </button>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        title="Delete this attempt?"
        confirmLabel="Delete"
        cancelLabel="Keep it"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          onDelete();
        }}
      >
        The recordings, transcripts and scores of this test will be deleted. This can’t be undone.
      </ConfirmDialog>
    </div>
  );
}
