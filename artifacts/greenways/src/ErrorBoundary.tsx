import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

/**
 * Keeps a single bad render from blanking the whole page.
 *
 * Anti-detect browsers expose a lot of half-mocked surface — Web Storage
 * that throws, media elements that refuse to load, spoofed APIs that return
 * the wrong shape. Any of those can surface as a render-time throw. Without
 * a boundary React unmounts the entire tree and the user sees nothing;
 * with one they get the rest of the site plus a way back.
 *
 * Deliberately has no localStorage, no fetch, and no icon dependency: it has
 * to work in exactly the environments that caused the error.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Console only — this component must not depend on storage or network.
    console.error("[greenway] render failed", error, info.componentStack);
  }

  private readonly reload = () => {
    try {
      window.location.reload();
    } catch {
      // A denied navigation is not worth surfacing over the fallback UI.
    }
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;

    return (
      <div
        role="alert"
        style={{
          minHeight: "100dvh",
          display: "grid",
          placeContent: "center",
          gap: "1rem",
          padding: "2rem",
          textAlign: "center",
          background: "#050505",
          color: "#f5f5f5",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <strong>Something went wrong while loading this page.</strong>
        <span style={{ opacity: 0.7, fontSize: "0.9rem" }}>
          Your browser profile may be blocking a feature the site needs.
        </span>
        <button
          type="button"
          onClick={this.reload}
          style={{
            justifySelf: "center",
            padding: "0.6rem 1.4rem",
            borderRadius: "999px",
            border: "1px solid rgba(255,255,255,0.25)",
            background: "#111",
            color: "inherit",
            cursor: "pointer",
          }}
        >
          Reload
        </button>
      </div>
    );
  }
}
