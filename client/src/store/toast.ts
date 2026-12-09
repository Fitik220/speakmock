import { create } from 'zustand';

export interface Toast {
  id: number;
  message: string;
}

interface ToastStore {
  toasts: Toast[];
  show: (message: string, ms?: number) => void;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToasts = create<ToastStore>((set, get) => ({
  toasts: [],
  show: (message, ms = 5000) => {
    const id = nextId++;
    set({ toasts: [...get().toasts.filter((t) => t.message !== message), { id, message }] });
    window.setTimeout(() => get().dismiss(id), ms);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

/** Callable from non-React code (audio manager). */
export const toast = (message: string) => useToasts.getState().show(message);
