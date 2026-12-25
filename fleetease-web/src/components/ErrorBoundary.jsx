import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    if (process.env.NODE_ENV !== 'production') {
      // eslint-disable-next-line no-console
      console.error('React ErrorBoundary caught:', error, info);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="container py-5">
          <div
            className="mx-auto text-center p-4 p-md-5 rounded"
            style={{
              maxWidth: 520,
              background: 'var(--fe-surface)',
              border: '1px solid var(--fe-danger-border)',
            }}
          >
            <AlertTriangle size={32} color="var(--fe-danger)" className="mb-3" />
            <h4 className="mb-2">Something went wrong</h4>
            <p className="small text-muted mb-4">
              {this.state.error?.message || 'An unexpected display error occurred. Please reload to continue.'}
            </p>
            <button
              type="button"
              className="btn btn-accent d-inline-flex align-items-center gap-2"
              onClick={() => window.location.reload()}
            >
              <RefreshCw size={14} />
              Reload application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
