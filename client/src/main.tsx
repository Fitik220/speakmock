import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles/global.css';
import { installAudioUnlock } from './audio/audioContext';
import { initMic } from './audio/micManager';
import { hydrateSession } from './engine/session';

installAudioUnlock();
initMic();
void hydrateSession(); // saved session for Resume (IndexedDB)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
