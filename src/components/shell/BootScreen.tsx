import { BrandMark } from "./BrandMark";

export function BootScreen() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-6" role="status">
      <div className="backdrop" aria-hidden="true" />
      <BrandMark className="h-20 w-20" />
      <h1 className="font-wordmark text-2xl text-slate-100 sm:text-3xl">DeepGEX</h1>
      <div className="h-px w-56 overflow-hidden bg-surface-4">
        <div className="h-full w-2/5 animate-boot-bar bg-spectrum" />
      </div>
      <p className="text-sm text-slate-400">Opening the market terminal</p>
    </div>
  );
}
