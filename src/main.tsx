import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// APK/local-server mode: when the build bakes in VITE_GEMINI_API_KEY (Capacitor
// Android build), intercept '/api/...' fetches and serve them client-side.
if ((import.meta.env.VITE_GEMINI_API_KEY as string | undefined)?.trim()) {
  const { installLocalApi } = await import('./localApi');
  installLocalApi();
}

createRoot(document.getElementById('root')!).render(<App />);
