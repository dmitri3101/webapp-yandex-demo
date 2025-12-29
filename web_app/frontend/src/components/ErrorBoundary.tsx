import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null
    };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      error,
      errorInfo: null
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
    

    if (error.message && error.message.includes('error #185')) {
      console.error('React Error #185: Maximum update depth exceeded');
      console.error('Это означает, что компонент вызывает setState в бесконечном цикле.');
      console.error('Проверьте useEffect, useMemo, или селекторы Zustand на бесконечные обновления.');
    }
    
    this.setState({
      error,
      errorInfo
    });
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div
          style={{
            padding: '20px',
            margin: '20px',
            border: '2px solid #e74c3c',
            borderRadius: '8px',
            backgroundColor: '#fee',
            fontFamily: 'monospace'
          }}
        >
          <h2 style={{ color: '#c0392b', marginTop: 0 }}>⚠️ Произошла ошибка</h2>
          <details style={{ marginTop: '10px' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 'bold', marginBottom: '10px' }}>
              Детали ошибки (нажмите для раскрытия)
            </summary>
            <div style={{ marginTop: '10px' }}>
              <strong>Ошибка:</strong>
              <pre
                style={{
                  backgroundColor: '#fff',
                  padding: '10px',
                  borderRadius: '4px',
                  overflow: 'auto',
                  fontSize: '12px'
                }}
              >
                {this.state.error?.toString()}
              </pre>
              {this.state.error?.message?.includes('error #185') && (
                <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#fff3cd', borderRadius: '4px' }}>
                  <strong>⚠️ Расшифровка ошибки #185:</strong>
                  <p style={{ margin: '5px 0' }}>
                    <strong>Maximum update depth exceeded</strong> - компонент вызывает обновление состояния в бесконечном цикле.
                  </p>
                  <p style={{ margin: '5px 0' }}>
                    <strong>Возможные причины:</strong>
                  </p>
                  <ul style={{ margin: '5px 0', paddingLeft: '20px' }}>
                    <li>setState вызывается в render без условий</li>
                    <li>useEffect без правильных зависимостей вызывает обновления</li>
                    <li>Селекторы Zustand создают новые ссылки при каждом вызове</li>
                    <li>useMemo/useCallback с неправильными зависимостями</li>
                  </ul>
                </div>
              )}
            </div>
            {this.state.errorInfo && (
              <div style={{ marginTop: '10px' }}>
                <strong>Stack trace:</strong>
                <pre
                  style={{
                    backgroundColor: '#fff',
                    padding: '10px',
                    borderRadius: '4px',
                    overflow: 'auto',
                    fontSize: '12px',
                    maxHeight: '300px'
                  }}
                >
                  {this.state.errorInfo.componentStack}
                </pre>
              </div>
            )}
            {this.state.error?.stack && (
              <div style={{ marginTop: '10px' }}>
                <strong>Error stack:</strong>
                <pre
                  style={{
                    backgroundColor: '#fff',
                    padding: '10px',
                    borderRadius: '4px',
                    overflow: 'auto',
                    fontSize: '12px',
                    maxHeight: '300px'
                  }}
                >
                  {this.state.error.stack}
                </pre>
              </div>
            )}
          </details>
          <button
            onClick={() => {
              this.setState({ hasError: false, error: null, errorInfo: null });
              window.location.reload();
            }}
            style={{
              marginTop: '20px',
              padding: '10px 20px',
              backgroundColor: '#3498db',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '14px'
            }}
          >
            Перезагрузить страницу
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

