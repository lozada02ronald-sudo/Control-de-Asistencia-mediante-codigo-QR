import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { InstructorActivationScreen } from './components/InstructorActivationScreen';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <ErrorBoundary>
      {/^(?:\/activar-instructor)\/?$/.test(window.location.pathname) ? <InstructorActivationScreen /> : <App />}
    </ErrorBoundary>
  );
}
