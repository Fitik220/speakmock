import { Navigate, Route, Routes } from 'react-router-dom';
import Start from './screens/Start';
import Part1 from './screens/Part1';
import Part2Prep from './screens/Part2Prep';
import Part2Speak from './screens/Part2Speak';
import Part3 from './screens/Part3';
import Results from './screens/Results';
import { Toaster } from './components/Toaster';

export default function App() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Start />} />
        <Route path="/part1" element={<Part1 />} />
        <Route path="/part2/prep" element={<Part2Prep />} />
        <Route path="/part2/speak" element={<Part2Speak />} />
        <Route path="/part3" element={<Part3 />} />
        <Route path="/results" element={<Results />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </>
  );
}
