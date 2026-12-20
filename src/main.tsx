import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/fraunces/index.css';
import './styles.css';
import App from './App';
import { initBackground } from './lib/background';

// Apply the saved background picture (if any) as early as possible. It is
// stored on this device only; the picture layer fades in once loaded.
void initBackground();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
