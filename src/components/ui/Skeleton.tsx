export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`ml-skeleton rounded-lg ${className}`} aria-hidden="true" />;
}

