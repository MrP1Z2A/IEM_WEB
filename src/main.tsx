import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import OwnerConsole from './owner/OwnerConsole';
import FinanceConsole from './owner/FinanceConsole';

const path = window.location.pathname;
const isOwnerConsole = /^\/owner\/?$/.test(path);
const isFinanceConsole = /^\/finance\/?$/.test(path);

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    {isOwnerConsole ? <OwnerConsole /> : isFinanceConsole ? <FinanceConsole /> : <App />}
  </React.StrictMode>,
);
