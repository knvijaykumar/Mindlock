import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

export interface CountdownTimerProps {
  serverTime: string | null;
  targetEndTime: string | null;
  label?: string;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export function CountdownTimer({
  serverTime,
  targetEndTime,
  label = 'Level Countdown',
}: CountdownTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

  useEffect(() => {
    if (!serverTime || !targetEndTime) {
      setRemainingMs(null);
      return;
    }

    const serverNow = Date.parse(serverTime);
    const target = Date.parse(targetEndTime);
    if (!Number.isFinite(serverNow) || !Number.isFinite(target)) {
      setRemainingMs(null);
      return;
    }

    const offsetMs = serverNow - Date.now();
    const tick = () => {
      const syncedNow = Date.now() + offsetMs;
      setRemainingMs(Math.max(0, target - syncedNow));
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [serverTime, targetEndTime]);

  const isUrgent = remainingMs !== null && remainingMs > 0 && remainingMs <= 5 * 60 * 1000;
  const isEnded = remainingMs === 0;

  const textColor = isEnded
    ? 'text-red-400'
    : isUrgent
      ? 'text-amber-300'
      : 'text-white';

  return (
    <div>
      <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-400">
        <Clock className={`w-3.5 h-3.5 ${isUrgent ? 'text-amber-400 animate-pulse' : 'text-cyan-400'}`} aria-hidden="true" />
        {label}
      </div>
      <div className={`mt-4 text-4xl sm:text-5xl font-mono font-semibold tracking-wider tabular-nums ${textColor}`}>
        {remainingMs === null ? '--:--:--' : formatDuration(remainingMs)}
      </div>
      <p className="mt-5 text-xs text-zinc-500 leading-relaxed border-t border-white/[0.08] pt-4">
        {remainingMs === null
          ? 'No active timed level right now.'
          : isEnded
            ? 'Time window ended. Submissions are closed.'
            : 'Synchronised with server clock.'}
      </p>
    </div>
  );
}

