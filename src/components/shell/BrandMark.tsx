export function BrandMark({ className }: { className?: string }) {
  return <img src="/logo.png" alt="DataCharts" className={['object-contain', className].filter(Boolean).join(' ')} />;
}
