import type { HTMLAttributes, ReactNode } from 'react';

export type CardGlow = 'none' | 'violet' | 'cyan' | 'active';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  glow?: CardGlow;
  hoverable?: boolean;
  children: ReactNode;
}

const GLOW_CLASSES: Record<CardGlow, string> = {
  none: 'border-white/[0.08]',
  violet: 'border-violet-500/35 shadow-[0_0_28px_-12px_rgba(139,92,246,0.4)]',
  cyan: 'border-cyan-500/35 shadow-[0_0_28px_-12px_rgba(6,182,212,0.4)]',
  active: 'border-cyan-400/45 ml-glow-active',
};

export function Card({
  glow = 'none',
  hoverable = false,
  className = '',
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={`ml-glass rounded-2xl border p-6 transition-all duration-200 ${GLOW_CLASSES[glow]} ${hoverable ? 'hover:-translate-y-0.5 hover:border-white/20' : ''} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

