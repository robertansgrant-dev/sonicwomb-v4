import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { trackVisit } from './utils/api';
import './index.css';

trackVisit();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
