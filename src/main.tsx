import React, { Component, type ErrorInfo, type ReactNode } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

import './index.css'

const reportRendererProblem = (kind: string, detail: string) => {
  void window.quietShelf?.reportDiagnostic({ kind, detail: detail.slice(0, 6000) }).catch(() => {})
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportRendererProblem('react-render-error', `${error.stack || error.message}\n${info.componentStack || ''}`)
  }

  render() {
    if (this.state.failed) return <main className="startup"><div className="startup-mark">栖</div><strong>这一页没有成功打开</strong><span>你的书籍、笔记和阅读位置没有被修改。请返回书房后再试。</span><button className="text-button" onClick={() => window.location.reload()}>重新打开书房</button></main>
    return this.props.children
  }
}

window.addEventListener('error', event => reportRendererProblem('window-error', event.error?.stack || event.message))
window.addEventListener('unhandledrejection', event => reportRendererProblem('unhandled-rejection', event.reason instanceof Error ? event.reason.stack || event.reason.message : String(event.reason)))

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <AppErrorBoundary><App /></AppErrorBoundary>
  </React.StrictMode>,
)

