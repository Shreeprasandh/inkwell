import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex-1 min-h-dvh bg-[#070707] text-[#ededed] font-mono flex items-center justify-center p-4">
      <div className="w-full max-w-md border border-[#242424] bg-[#0d0d0d] p-6 text-center flex flex-col items-center gap-3">
        <div className="text-xs font-bold tracking-[0.22em] text-[#f5c451]">[ 404 · CARTRIDGE NOT FOUND ]</div>
        <p className="text-xs text-[#a3a3a3]">That arcade route does not exist in Inkwell.</p>
        <Link
          href="/"
          className="px-4 py-2 text-xs font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/15"
        >
          [ ← RETURN TO ARCADE ]
        </Link>
      </div>
    </main>
  );
}
