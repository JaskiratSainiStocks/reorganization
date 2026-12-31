import { cn } from "@/lib/utils";

interface MarketStripProps {
  markets: { id: string; label: string }[];
  quotes: Record<string, { price: number } | undefined>;
  activeId: string;
  onSelect: (id: string) => void;
}

/** One-tap switch between markets, each with its live price. */
export function MarketStrip({ markets, quotes, activeId, onSelect }: MarketStripProps) {
  return (
    <div className="flex gap-1 overflow-x-auto" role="group" aria-label="Markets">
      {markets.map((market) => {
        const price = quotes[market.id]?.price ?? 0;
        const active = market.id === activeId;
        return (
          <button
            key={market.id}
            type="button"
            aria-pressed={active}
            title={market.label}
            onClick={() => onSelect(market.id)}
            className={cn(
              "flex shrink-0 items-baseline gap-2 rounded-lg border px-3 py-1.5 font-mono text-xs tabular-nums transition-colors",
              active
                ? "border-ion-400/60 bg-ion-500/15 text-slate-50"
                : "border-transparent text-slate-400 hover:bg-surface-2 hover:text-slate-100",
            )}
          >
            <span className="font-sans font-semibold">{market.id}</span>
            {price > 0 ? price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
          </button>
        );
      })}
    </div>
  );
}
