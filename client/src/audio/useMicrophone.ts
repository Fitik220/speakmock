import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { DEFAULT_DEVICE_ID, useSettings } from '../store/settings';
import { acquireMic, initMic, retryMic, useMic, type MicState } from './micManager';

export interface UseMicrophone extends MicState {
  selectedDeviceId: string;
  selectDevice: (deviceId: string) => void;
  /** Ask again (after the user unblocked the mic in site settings). */
  retry: () => void;
}

/**
 * Microphone state for a screen. With `active`, the mic is held open while the
 * component is mounted and released (tracks stopped) on unmount.
 */
export function useMicrophone({ active }: { active: boolean }): UseMicrophone {
  const state = useMic(useShallow((s) => s));
  const selectedDeviceId = useSettings((s) => s.deviceId);
  const setSetting = useSettings((s) => s.set);

  useEffect(() => {
    initMic();
  }, []);

  useEffect(() => {
    if (!active) return;
    return acquireMic();
  }, [active]);

  return {
    ...state,
    selectedDeviceId,
    selectDevice: (id) => setSetting('deviceId', id || DEFAULT_DEVICE_ID),
    retry: retryMic,
  };
}
