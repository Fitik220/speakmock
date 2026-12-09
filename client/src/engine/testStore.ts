import { create } from 'zustand';
import type { TestMode } from '@shared/index';
import { mockNotes } from '../data/mock';

// Minimal Stage 1 store. The full test state machine arrives in Stage 3.
interface TestState {
  mode: TestMode;
  notes: string;
  setMode: (mode: TestMode) => void;
  setNotes: (notes: string) => void;
}

export const useTestStore = create<TestState>((set) => ({
  mode: 'full',
  notes: mockNotes,
  setMode: (mode) => set({ mode }),
  setNotes: (notes) => set({ notes }),
}));
