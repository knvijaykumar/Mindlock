import { Activity, Building2, CheckCircle2, Layers, ShieldCheck, Users } from 'lucide-react';
import { Card, ProgressBar, StatusBadge } from '../ui';
import type { AdminHall, AdminLevel, AdminTeam } from '../../lib/adminApi';

interface OverviewSectionProps {
  teams: AdminTeam[];
  halls: AdminHall[];
  levels: AdminLevel[];
  onNavigate: (section: string) => void;
}

export function OverviewSection({ teams, halls, levels, onNavigate }: OverviewSectionProps) {
  const totalParticipants = teams.reduce((sum, t) => sum + (t.memberCount || 0), 0);
  const activeTeams = teams.filter((t) => t.status === 'active').length;
  const lockedTeams = teams.filter((t) => t.status === 'locked').length;
  const checkedInTeams = teams.filter((t) => t.checkedIn).length;
  const activeLevels = levels.filter((l) => l.isActive).length;

  const stats = [
    { label: 'Registered Teams', value: `${teams.length} / 120`, icon: Users, color: 'text-violet-400', target: 'teams' },
    { label: 'Participants', value: totalParticipants, icon: ShieldCheck, color: 'text-cyan-400', target: 'teams' },
    { label: 'Checked-In Teams', value: checkedInTeams, icon: CheckCircle2, color: 'text-emerald-400', target: 'attendance' },
    { label: 'Active / Locked', value: `${activeTeams} / ${lockedTeams}`, icon: Activity, color: 'text-amber-300', target: 'teams' },
    { label: 'Active Levels', value: `${activeLevels} / 3`, icon: Layers, color: 'text-cyan-300', target: 'levels' },
    { label: 'Halls Configured', value: halls.length, icon: Building2, color: 'text-violet-300', target: 'halls' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.label}
              type="button"
              onClick={() => onNavigate(s.target)}
              className="text-left cursor-pointer"
            >
              <Card hoverable className="p-5 flex items-center justify-between gap-4">
                <div>
                  <span className="text-[11px] font-mono uppercase tracking-[0.18em] text-zinc-400">
                    {s.label}
                  </span>
                  <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono text-white">
                    {s.value}
                  </div>
                </div>
                <div className="w-11 h-11 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-center shrink-0">
                  <Icon className={`w-5 h-5 ${s.color}`} aria-hidden="true" />
                </div>
              </Card>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Team Capacity</h3>
            <span className="text-xs font-mono text-zinc-400">{teams.length} / 120</span>
          </div>
          <ProgressBar value={teams.length} max={120} />
          <p className="text-xs text-zinc-500">
            Database-enforced cap of 120 teams (maximum 4 members each).
          </p>
        </Card>

        <Card className="p-6 space-y-3">
          <h3 className="text-sm font-semibold text-white">Level Status</h3>
          {levels.length === 0 ? (
            <p className="text-xs text-zinc-500">No levels configured yet.</p>
          ) : (
            <div className="space-y-2.5">
              {levels.map((l) => (
                <div
                  key={l.levelId}
                  className="flex items-center justify-between rounded-xl bg-[#070910] border border-white/[0.08] px-3.5 py-2.5"
                >
                  <div>
                    <span className="text-xs font-mono text-cyan-400 mr-2">{l.levelId}</span>
                    <span className="text-sm text-zinc-200">{l.levelName}</span>
                  </div>
                  <StatusBadge tone={l.isActive ? 'active' : 'locked'} pulse={l.isActive}>
                    {l.isActive ? 'Active' : 'Inactive'}
                  </StatusBadge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

