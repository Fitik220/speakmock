import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useMicrophone } from '../audio/useMicrophone';
import { hydrateSession, useSession } from '../engine/session';
import { partNumber, ROUTE_OF_STAGE } from '../engine/selectors';
import { MicBlockedScreen } from './MicBlockedScreen';

/**
 * Test screens open only while a session is running, and always on the
 * screen that matches the engine stage (this is also how the test moves from
 * screen to screen). No session → Start (which offers Resume if one is saved).
 * Holds the microphone for the whole test.
 */
export function TestRoute({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const hydrated = useSession((s) => s.hydrated);
  const stage = useSession((s) => s.state?.stage);
  const running = !!stage && stage !== 'finished';
  const mic = useMicrophone({ active: running });

  useEffect(() => {
    void hydrateSession();
  }, []);

  if (!hydrated && !stage) return null;
  if (!stage) return <Navigate to="/" replace state={{ from: pathname }} />;
  const route = ROUTE_OF_STAGE[stage];
  if (route !== pathname) return <Navigate to={route} replace />;
  if (mic.permission === 'denied' || mic.permission === 'unsupported') {
    return <MicBlockedScreen part={partNumber(stage)} reason={mic.permission} />;
  }
  return <>{children}</>;
}

/** Results only for a finished session (the running one or the last saved). */
export function ResultsRoute({ children }: { children: ReactNode }) {
  const hydrated = useSession((s) => s.hydrated);
  const stage = useSession((s) => s.state?.stage);
  const last = useSession((s) => s.last);

  useEffect(() => {
    void hydrateSession();
  }, []);

  if (stage && stage !== 'finished') return <Navigate to={ROUTE_OF_STAGE[stage]} replace />;
  if (!hydrated) return null;
  if (!last) return <Navigate to="/" replace />;
  return <>{children}</>;
}
