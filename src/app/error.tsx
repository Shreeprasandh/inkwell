"use client";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex-1 min-h-dvh bg-[#070707] text-[#ededed] font-mono flex items-center justify-center p-4">
      <div
        role="alert"
        className="w-full max-w-md border border-[#7f1d1d] bg-[#0d0d0d] p-6 text-center flex flex-col items-center gap-3"
      >
        <div className="text-xs font-bold tracking-[0.22em] text-[#fb7185]">
          [ INKWELL · RUNTIME FAULT ]
        </div>
        <p className="text-xs text-[#a3a3a3] break-words max-w-full">
          {error?.message || "An unexpected error interrupted this screen."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 text-xs font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/15 cursor-pointer"
          >
            [ ↻ RETRY ]
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ RELOAD PAGE ]
          </button>
        </div>
      </div>
    </main>
  );
}
