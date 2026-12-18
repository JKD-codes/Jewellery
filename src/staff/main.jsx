import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// The shop's own stylesheet: same fonts, colours, buttons, chips and fields.
import '../styles.css';
import './staff.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
