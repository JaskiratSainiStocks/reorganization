export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="brand-spectrum" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="var(--color-rise-400)" />
          <stop offset="0.5" stopColor="var(--color-ion-400)" />
          <stop offset="1" stopColor="var(--color-fall-400)" />
        </linearGradient>
      </defs>
      <path
        d="M4 21c5 0 5.500-13 9-13s3 16 6.500 16S24 14 28 14"
        fill="none"
        stroke="url(#brand-spectrum)"
        strokeWidth="2.800"
        strokeLinecap="round"
      />
    </svg>
  );
}
