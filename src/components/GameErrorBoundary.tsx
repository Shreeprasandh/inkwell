"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

interface GameErrorBoundaryProps {
  gameId: string;
  gameTitle: string;
  resetKey: string | number;
  onReboot: () => void;
  onBack: () => void;
  children: ReactNode;
}

interface GameErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  errorMessage: string;
}

/**
 * Isolates runtime render crashes and post-deploy ChunkLoadErrors inside individual
 * game cartridges so GameShell, Launcher, and active online sockets remain alive.
 */
export class GameErrorBoundary extends Component<GameErrorBoundaryProps, GameErrorBoundaryState> {
  state: GameErrorBoundaryState = {
    hasError: false,
    isChunkError: false,
    errorMessage: "",
  };

  static getDerivedStateFromError(error: unknown): GameErrorBoundaryState {
    const msg = error instanceof Error ? error.message : String(error ?? "Unknown error");
    const name = error instanceof Error ? error.name : "";
    const isChunkError =
      name === "ChunkLoadError" ||
      /loading chunk|failed to fetch dynamically imported module|chunkloaderror/i.test(msg);
    return {
      hasError: true,
      isChunkError,
      errorMessage: msg.slice(0, 220),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (process.env.NODE_ENV !== "production") {
      console.error("[GameErrorBoundary]", this.props.gameId, error, info.componentStack);
    }
  }

  componentDidUpdate(prevProps: GameErrorBoundaryProps) {
    if (
      this.state.hasError &&
      (prevProps.gameId !== this.props.gameId || prevProps.resetKey !== this.props.resetKey)
    ) {
      this.setState({ hasError: false, isChunkError: false, errorMessage: "" });
    }
  }

  private handleReboot = () => {
    this.setState({ hasError: false, isChunkError: false, errorMessage: "" });
    this.props.onReboot();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="w-full max-w-md mx-auto border border-[#7f1d1d] bg-[#0a0707] p-6 text-center flex flex-col items-center gap-3 font-mono"
      >
        <div className="text-xs font-bold tracking-[0.22em] text-[#fb7185]">
          {this.state.isChunkError ? "[ UPDATE DETECTED ]" : "[ CARTRIDGE FAULT ]"}
        </div>
        <p className="text-xs text-[#d4d4d4]">
          {this.state.isChunkError
            ? `${this.props.gameTitle} has a newer build on the server. Reload once to sync assets.`
            : `${this.props.gameTitle} encountered a runtime error. Your shell and room session are still safe.`}
        </p>
        {this.state.errorMessage && (
          <p className="text-[10px] text-[#858585] break-all max-w-full">
            {this.state.errorMessage}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {this.state.isChunkError ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3.5 py-2 text-xs font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/15 cursor-pointer"
            >
              [ ↻ RELOAD APP ]
            </button>
          ) : (
            <button
              type="button"
              onClick={this.handleReboot}
              className="px-3.5 py-2 text-xs font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/15 cursor-pointer"
            >
              [ ↻ REBOOT CARTRIDGE ]
            </button>
          )}
          <button
            type="button"
            onClick={this.props.onBack}
            className="px-3.5 py-2 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ ← RETURN TO LAUNCHER ]
          </button>
        </div>
      </div>
    );
  }
}
