import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { OverlayHUD } from './components/OverlayHUD';
import './index.css';
import { t } from './services/language.js';

const isOverlay = typeof window !== 'undefined' && (
  window.location.search.includes('overlay=true') ||
  window.location.hash.includes('overlay')
);

// The floating panel sits in a see-through window
if (isOverlay) document.documentElement.classList.add('is-hud');

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('UI Runtime Error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="crash">
          <h1>{t('The app hit a problem')}</h1>
          <pre>{this.state.error?.toString()}</pre>
          <button type="button" className="btn primary" onClick={() => window.location.reload()}>{t('Reload')}</button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isOverlay ? <OverlayHUD /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>
);
