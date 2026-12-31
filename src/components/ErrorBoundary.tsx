import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clearAllDrafts } from '../utils/storage';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string;
  copied: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: '',
    copied: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({
      error,
      componentStack: info.componentStack ?? '',
    });
    console.error('MBT Studio runtime error:', error, info);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleClearAndReload = (): void => {
    clearAllDrafts();
    window.location.reload();
  };

  private handleCopyDetails = async (): Promise<void> => {
    const details = this.formatErrorDetails();
    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: true });
      window.setTimeout(() => {
        this.setState({ copied: false });
      }, 2200);
    } catch {
      // Clipboard API may be unavailable on non-secure contexts
    }
  };

  private formatErrorDetails(): string {
    const name = this.state.error?.name || 'Error';
    const message = this.state.error?.message || 'Unknown rendering error';
    const stack = this.state.error?.stack || '';
    const componentStack = this.state.componentStack.trim();
    return [
      `MBT Studio Error: ${name}: ${message}`,
      stack ? `\nStack:\n${stack}` : '',
      componentStack ? `\nComponent Stack:\n${componentStack}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message = this.state.error?.message || 'An unexpected error prevented the app from loading.';
    const stackText = this.formatErrorDetails();

    return (
      <div className="min-h-dvh w-full bg-[#FEFCE8] text-[#1F2937] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-xl rounded-2xl border border-[#EAB308] bg-[#FFFBEB] p-6 sm:p-8 shadow-sm space-y-5">
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold tracking-tight text-[#1F2937]">
              MBT Studio encountered an error
            </h1>
            <p className="text-sm text-[#4B5563]">
              The page caught a runtime error instead of rendering a blank screen. Try reloading or
              resetting saved drafts below.
            </p>
          </div>

          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 font-mono break-words">
            {this.state.error?.name ? `${this.state.error.name}: ` : ''}
            {message}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleReload}
              className="h-10 px-4 rounded-xl bg-[#1F2937] text-[#FEFCE8] text-sm font-medium hover:bg-[#374151] transition-colors cursor-pointer"
            >
              Reload Page
            </button>
            <button
              type="button"
              onClick={this.handleClearAndReload}
              className="h-10 px-4 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] text-sm font-medium hover:bg-[#FEF08A] transition-colors cursor-pointer"
            >
              Clear Drafts &amp; Reload
            </button>
            <button
              type="button"
              onClick={() => void this.handleCopyDetails()}
              className="h-10 px-4 rounded-xl border border-[#FDE047] bg-white text-[#4B5563] text-sm font-medium hover:text-[#1F2937] transition-colors cursor-pointer"
            >
              {this.state.copied ? 'Copied' : 'Copy Error'}
            </button>
          </div>

          <details className="rounded-xl border border-[#FDE047] bg-white/80">
            <summary className="px-4 py-2.5 text-xs font-semibold text-[#713F12] cursor-pointer select-none">
              Technical details
            </summary>
            <pre className="px-4 pb-4 pt-1 text-[11px] leading-relaxed text-[#374151] font-mono overflow-x-auto whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
              {stackText}
            </pre>
          </details>
        </div>
      </div>
    );
  }
}
