import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Route, Routes } from 'react-router-dom';
import Start from './screens/Start';
import { Toaster } from './components/Toaster';
import { ResultsRoute, TestRoute } from './components/TestRoute';

// The first screen is in the main bundle; the rest load when they are opened.
const TEST_SCREENS = {
  part1: () => import('./screens/Part1'),
  part2Prep: () => import('./screens/Part2Prep'),
  part2Speak: () => import('./screens/Part2Speak'),
  part3: () => import('./screens/Part3'),
  results: () => import('./screens/Results'),
};
const Part1 = lazy(TEST_SCREENS.part1);
const Part2Prep = lazy(TEST_SCREENS.part2Prep);
const Part2Speak = lazy(TEST_SCREENS.part2Speak);
const Part3 = lazy(TEST_SCREENS.part3);
const History = lazy(() => import('./screens/History'));
const Results = lazy(TEST_SCREENS.results);
const PastResults = lazy(() =>
  import('./screens/Results').then((m) => ({ default: m.PastResults })),
);
const Privacy = lazy(() => import('./screens/Privacy'));
const NotFound = lazy(() => import('./screens/NotFound'));

/** Shown for the moment a screen's code is loading. */
function Loading() {
  return (
    <div className="page routeLoading" role="status" aria-label="Loading">
      <span className="spinner" aria-hidden="true" />
    </div>
  );
}

const test = (el: ReactNode) => <TestRoute>{el}</TestRoute>;

export default function App() {
  // Fetched in the background soon after the start: no wait between the parts of a test.
  useEffect(() => {
    const t = window.setTimeout(() => {
      Object.values(TEST_SCREENS).forEach((load) => void load().catch(() => {}));
    }, 2000);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Start />} />
          <Route path="/part1" element={test(<Part1 />)} />
          <Route path="/part2/prep" element={test(<Part2Prep />)} />
          <Route path="/part2/speak" element={test(<Part2Speak />)} />
          <Route path="/part3" element={test(<Part3 />)} />
          <Route
            path="/results"
            element={
              <ResultsRoute>
                <Results />
              </ResultsRoute>
            }
          />
          <Route path="/results/:sessionId" element={<PastResults />} />
          <Route path="/history" element={<History />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <Toaster />
    </>
  );
}
