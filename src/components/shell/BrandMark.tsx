export function BrandMark({ className }: { className?: string }) {
  return <img src="/logo.png" alt="DataCharts" className={cn('object-contain', className)} />;
}
