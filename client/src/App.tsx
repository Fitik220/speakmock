import { Navigate, Route, Routes } from 'react-router-dom';
import Start from './screens/Start';
import Part1 from './screens/Part1';
import Part2Prep from './screens/Part2Prep';
import Part2Speak from './screens/Part2Speak';
import Part3 from './screens/Part3';
import History from './screens/History';
import Results, { PastResults } from './screens/Results';
import { Toaster } from './components/Toaster';
import { ResultsRoute, TestRoute } from './components/TestRoute';

export default function App() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Start />} />
        <Route
          path="/part1"
          element={
            <TestRoute>
              <Part1 />
            </TestRoute>
          }
        />
        <Route
          path="/part2/prep"
          element={
            <TestRoute>
              <Part2Prep />
            </TestRoute>
          }
        />
        <Route
          path="/part2/speak"
          element={
            <TestRoute>
              <Part2Speak />
            </TestRoute>
          }
        />
        <Route
          path="/part3"
          element={
            <TestRoute>
              <Part3 />
            </TestRoute>
          }
        />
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
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </>
  );
}
