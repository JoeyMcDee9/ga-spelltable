import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './app/app.css';

// ?layout=1080p: a fixed 1920x1080 page, so an OBS window capture lines up exactly.
if (new URLSearchParams(location.search).get('layout') === '1080p') document.documentElement.classList.add('fixed-1080p');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
