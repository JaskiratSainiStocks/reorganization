interface GammaCorridorProps {
  symbol: string;
  spot: number;
  putWall: number | null | undefined;
  gammaFlip: number | null | undefined;
  callWall: number | null | undefined;
  lowerMove: number | null | undefined;
  upperMove: number | null | undefined;
}

const MIN_LABEL_GAP = 15;

const isPrice = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

function formatPrice(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Spreads label centres (in %) so neighbours never overlap while staying near their marks. */
function spreadLabels(positions: number[]): number[] {
  const out = positions.map((p) => Math.min(93, Math.max(7, p)));
  for (let i = 1; i < out.length; i += 1) out[i] = Math.max(out[i], out[i - 1] + MIN_LABEL_GAP);
  const overflow = out.length ? out[out.length - 1] - 93 : 0;
  if (overflow > 0) {
    out[out.length - 1] = 93;
    for (let i = out.length - 2; i >= 0; i -= 1) out[i] = Math.min(out[i], out[i + 1] - MIN_LABEL_GAP);
  }
  return out;
}

/** Where price sits between the dealer walls right now. */
export function GammaCorridor({ symbol, spot, putWall, gammaFlip, callWall, lowerMove, upperMove }: GammaCorridorProps) {
  const levels = [
    { id: "put", label: "Put wall", value: putWall, text: "text-fall-400", bar: "bg-fall-400" },
    { id: "flip", label: "Gamma flip", value: gammaFlip, text: "text-solar-400", bar: "bg-solar-400" },
    { id: "call", label: "Call wall", value: callWall, text: "text-rise-400", bar: "bg-rise-400" },
  ]
    .filter((level): level is typeof level & { value: number } => isPrice(level.value))
    .sort((a, b) => a.value - b.value);

  if (!isPrice(spot) || levels.length === 0) {
    return (
      <section className="dc-panel px-5 py-4 text-sm text-slate-400" aria-label={`${symbol} gamma corridor`}>
        Waiting for {symbol} dealer levels
      </section>
    );
  }

  const bounds = [spot, ...levels.map((l) => l.value), lowerMove, upperMove].filter(isPrice);
  const low = Math.min(...bounds);
  const high = Math.max(...bounds);
  const pad = (high - low) * 0.05 || spot * 0.001;
  const at = (value: number) => ((value - (low - pad)) / (high - low + pad * 2)) * 100;

  const spotAt = at(spot);
  const flipAt = isPrice(gammaFlip) ? at(gammaFlip) : 50;
  const labelAt = spreadLabels(levels.map((l) => at(l.value)));
  const aboveFlip = isPrice(gammaFlip) && spot >= gammaFlip;
  const hasMove = isPrice(lowerMove) && isPrice(upperMove);

  return (
    <section className="dc-panel px-4 pt-3 pb-4 sm:px-6" aria-label={`${symbol} gamma corridor`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-sm font-semibold text-slate-100">{symbol} gamma corridor</h2>
        {isPrice(gammaFlip) && (
          <p className="text-xs text-slate-400">
            {formatPrice(Math.abs(spot - gammaFlip))} pts {aboveFlip ? "above" : "below"} flip,{" "}
            <span className={aboveFlip ? "text-rise-400" : "text-fall-400"}>
              {aboveFlip ? "dealers dampen moves" : "dealers amplify moves"}
            </span>
          </p>
        )}
      </div>

      <div className="relative mt-9 h-10">
        <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-surface-3">
          <div
            className="absolute inset-y-0 left-0 bg-linear-to-r from-fall-600/20 to-fall-400/80"
            style={{ width: `${flipAt}%` }}
          />
          <div
            className="absolute inset-y-0 right-0 bg-linear-to-r from-rise-400/80 to-rise-600/20"
            style={{ left: `${flipAt}%` }}
          />
        </div>
        {hasMove && (
          <div
            className="absolute inset-y-0.5 rounded-md border border-dashed border-ion-300/45"
            style={{ left: `${at(lowerMove)}%`, width: `${at(upperMove) - at(lowerMove)}%` }}
            title={`One-day expected range ${formatPrice(lowerMove)} to ${formatPrice(upperMove)}`}
          />
        )}
        {levels.map((level) => (
          <span
            key={level.id}
            aria-hidden="true"
            className={`absolute inset-y-1 w-[3px] -translate-x-1/2 rounded-full transition-[left] duration-700 ${level.bar}`}
            style={{ left: `${at(level.value)}%` }}
          />
        ))}
        <div className="absolute inset-y-0 transition-[left] duration-700 ease-out" style={{ left: `${spotAt}%` }}>
          <span className="absolute -top-7 left-0 -translate-x-1/2 rounded-md bg-primary px-2 py-0.5 font-mono text-xs font-bold text-primary-foreground tabular-nums">
            {formatPrice(spot)}
          </span>
          <span aria-hidden="true" className="absolute -top-2 bottom-0 w-px -translate-x-1/2 bg-slate-50" />
          <span aria-hidden="true" className="absolute top-1/2 -mt-1.5 -ml-1.5 h-3 w-3 animate-pulse-ring rounded-full border border-slate-50" />
          <span aria-hidden="true" className="absolute top-1/2 -mt-1.5 -ml-1.5 h-3 w-3 rounded-full bg-slate-50 shadow-[0_0_18px_4px_var(--color-ion-400)]" />
        </div>
      </div>

      <dl className="relative mt-2 grid grid-cols-3 gap-2 sm:block sm:h-9">
        {levels.map((level, i) => (
          <div
            key={level.id}
            className="text-center sm:absolute sm:-translate-x-1/2"
            style={{ left: `${labelAt[i]}%` }}
          >
            <dt className="text-[11px] text-slate-400">{level.label}</dt>
            <dd className={`font-mono text-xs font-semibold tabular-nums ${level.text}`}>{formatPrice(level.value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
