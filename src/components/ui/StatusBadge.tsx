import type { ReactNode } from 'react';

export type BadgeTone =
  | 'active'
  | 'locked'
  | 'completed'
  | 'pending'
  | 'qualified'
  | 'eliminated'
  | 'info';

export interface StatusBadgeProps {
  tone: BadgeTone;
  children: ReactNode;
  pulse?: boolean;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, { badge: string; dot: string }> = {
  active: {
    badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/35',
    dot: 'bg-cyan-400',
  },
  locked: {
    badge: 'bg-zinc-800/80 text-zinc-400 border-white/10',
    dot: 'bg-zinc-500',
  },
  completed: {
    badge: 'bg-emerald-500/12 text-emerald-300 border-emerald-400/30',
    dot: 'bg-emerald-400',
  },
  pending: {
    badge: 'bg-amber-500/12 text-amber-300 border-amber-400/30',
    dot: 'bg-amber-400',
  },
  qualified: {
    badge: 'bg-violet-500/15 text-violet-300 border-violet-400/35',
    dot: 'bg-violet-400',
  },
  eliminated: {
    badge: 'bg-red-500/12 text-red-300 border-red-400/30',
    dot: 'bg-red-400',
  },
  info: {
    badge: 'bg-white/[0.06] text-zinc-300 border-white/12',
    dot: 'bg-zinc-300',
  },
};

export function StatusBadge({
  tone,
  children,
  pulse = false,
  className = '',
}: StatusBadgeProps) {
  const styles = TONE_CLASSES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide ${styles.badge} ${className}`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${styles.dot} ${pulse ? 'animate-pulse' : ''}`}
      />
      {children}
    </span>
  );
}

