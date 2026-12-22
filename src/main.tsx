import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import OwnerConsole from './owner/OwnerConsole';

const isOwnerConsole = /^\/owner\/?$/.test(window.location.pathname);

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    {isOwnerConsole ? <OwnerConsole /> : <App />}
  </React.StrictMode>,
);
