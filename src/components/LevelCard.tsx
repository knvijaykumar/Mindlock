import { CheckCircle2, Lock, Zap } from 'lucide-react';
import { Card, StatusBadge } from './ui';

export type LevelStatus = 'locked' | 'active' | 'completed';

export interface LevelCardItem {
  id: 'L1' | 'L2' | 'L3';
  label: string;
  title: string;
  status: LevelStatus;
}

const STATUS_META: Record<
  LevelStatus,
  {
    text: string;
    description: string;
    glow: 'none' | 'active';
  }
> = {
  locked: {
    text: 'Locked',
    glow: 'none',
    description: 'This stage will unlock once authorised by the organisers.',
  },
  active: {
    text: 'Active',
    glow: 'active',
    description: 'This stage is currently active and awaiting live challenge content.',
  },
  completed: {
    text: 'Completed',
    glow: 'none',
    description: 'This stage has been completed by your team.',
  },
};

function StatusIcon({ status }: { status: LevelStatus }) {
  if (status === 'locked') {
    return <Lock className="w-4 h-4 text-zinc-500" aria-hidden="true" />;
  }
  if (status === 'completed') {
    return <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />;
  }
  return <Zap className="w-4 h-4 text-cyan-400" aria-hidden="true" />;
}

export function LevelCard({ level }: { level: LevelCardItem }) {
  const meta = STATUS_META[level.status];

  return (
    <Card
      glow={meta.glow}
      hoverable
      className="flex flex-col justify-between gap-5 p-5 sm:p-6"
    >
      <div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-mono uppercase tracking-[0.2em] text-zinc-400">
            {level.label}
          </span>
          <StatusBadge tone={level.status} pulse={level.status === 'active'}>
            {meta.text}
          </StatusBadge>
        </div>

        <h3
          className={`mt-4 text-base sm:text-lg font-semibold tracking-tight ${
            level.status === 'locked' ? 'text-zinc-300' : 'text-white'
          }`}
        >
          {level.title}
        </h3>
        <p className="mt-2 text-xs sm:text-sm text-zinc-400 leading-relaxed">
          {meta.description}
        </p>
      </div>

      <div className="flex items-center justify-between border-t border-white/[0.08] pt-3.5 text-xs">
        <span className="font-mono text-zinc-500">{level.id}</span>
        <span className="inline-flex items-center gap-1.5 text-zinc-300">
          <StatusIcon status={level.status} />
          {meta.text}
        </span>
      </div>
    </Card>
  );
}
