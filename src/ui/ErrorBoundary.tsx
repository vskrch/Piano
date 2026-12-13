import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || "Unexpected rendering error" };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Piano61 ErrorBoundary:", error, info.componentStack);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="recovery-screen" role="alert">
          <h1>Piano61 recovered from an error</h1>
          <p>{this.state.message}</p>
          <button
            type="button"
            className="primary"
            onClick={() => {
              this.setState({ hasError: false, message: "" });
              window.location.reload();
            }}
          >
            Reload Piano61
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
