import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ThermalPrintApp } from './apps/ThermalPrintApp';
import './index.css';

createRoot(document.getElementById('thermal-root')!).render(
  <StrictMode>
    <ThermalPrintApp />
  </StrictMode>
);
