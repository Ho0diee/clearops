import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/index.css';
import { App } from './App';
import { registerServiceWorker, syncExistingPushSubscription } from './utils/pushClient';

if (typeof window !== 'undefined') {
  void registerServiceWorker().then(() => {
    void syncExistingPushSubscription();
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
