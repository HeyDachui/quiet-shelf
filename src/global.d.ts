import type { AiConfig, BookContent, IndexProgress, LibraryView } from './types'

declare global {
  interface Window {
    quietShelf: {
      windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void>
      onWindowFocusChanged(listener: (focused: boolean) => void): () => void
      getLibrary(): Promise<LibraryView>
      refreshLibrary(): Promise<LibraryView>
      cancelLibraryRefresh(): Promise<boolean>
      onLibraryIndexProgress(listener: (progress: IndexProgress) => void): () => void
      readBook(id: string): Promise<BookContent>
      bookUrl(id: string): Promise<string>
      revealBook(id: string): Promise<void>
      copyText(value: string): Promise<void>
      chooseRoot(): Promise<LibraryView | null>
      removeRoot(id: string): Promise<LibraryView>
      chooseStructuredCatalog(): Promise<LibraryView | null>
      removeStructuredCatalog(): Promise<LibraryView>
      getAiConfig(): Promise<AiConfig>
      saveAiConfig(config: Pick<AiConfig, 'enabled' | 'provider' | 'endpoint' | 'model'> & { apiKey?: string; clearApiKey?: boolean }): Promise<AiConfig>
      approveAiEndpoint(config: Pick<AiConfig, 'enabled' | 'provider' | 'endpoint' | 'model'>): Promise<AiConfig>
      askAi(input: { question: string; context: string; title: string }): Promise<string>
      reportDiagnostic(input: { kind: string; detail: string }): Promise<void>
    }
  }
}

export {}
