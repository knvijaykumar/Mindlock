import { useCallback, useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Card, StatusBadge } from '../ui';
import { adminApi, type AdminHall, type HallTeamRoster } from '../../lib/adminApi';

interface AttendanceSectionProps {
  jwt: string;
  halls: AdminHall[];
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function AttendanceSection({ jwt, halls, notify }: AttendanceSectionProps) {
  const [selectedHallId, setSelectedHallId] = useState(halls[0]?.id || '');
  const [roster, setRoster] = useState<HallTeamRoster[]>([]);
  const [loading, setLoading] = useState(false);

  const loadRoster = useCallback(async () => {
    if (!selectedHallId) {
      setRoster([]);
      return;
    }
    setLoading(true);
    try {
      const res = await adminApi.listHallTeams(jwt, selectedHallId);
      setRoster(res.teams);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load hall roster.');
    } finally {
      setLoading(false);
    }
  }, [jwt, selectedHallId, notify]);

  useEffect(() => {
    if (!selectedHallId && halls[0]?.id) {
      setSelectedHallId(halls[0].id);
    }
  }, [halls, selectedHallId]);

  useEffect(() => {
    void loadRoster();
  }, [loadRoster]);

  async function toggleMember(teamId: string, memberId: string, nextPresent: boolean) {
    try {
      await adminApi.updateAttendance(jwt, teamId, memberId, nextPresent);
      await loadRoster();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update attendance.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="max-w-xs">
        <label className="block text-xs font-mono uppercase tracking-[0.18em] text-zinc-400 mb-1.5">
          Select Hall
        </label>
        <select
          value={selectedHallId}
          onChange={(e) => setSelectedHallId(e.target.value)}
          className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white"
        >
          <option value="">Choose a hall...</option>
          {halls.map((h) => (
            <option key={h.id} value={h.id}>
              {h.hallName} ({h.assignedTeams} teams)
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-zinc-400">Loading attendance...</Card>
      ) : roster.length === 0 ? (
        <Card className="p-8 text-center text-xs text-zinc-500">
          {selectedHallId ? 'No teams assigned to this hall.' : 'Create a hall and assign teams to track attendance.'}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {roster.map((team) => (
            <Card key={team.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs font-mono text-cyan-300">{team.teamCode || '—'}</span>
                  <h4 className="text-base font-semibold text-white">{team.teamName}</h4>
                </div>
                <StatusBadge tone={team.checkedIn ? 'completed' : 'pending'}>
                  {team.checkedIn ? 'Checked In' : 'Pending'}
                </StatusBadge>
              </div>
              <div className="space-y-2 border-t border-white/[0.08] pt-3">
                {team.members.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#070910] border border-white/[0.06] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-zinc-200 truncate">{m.name}</div>
                      <div className="text-[11px] text-zinc-500 truncate">{m.email}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleMember(team.id, m.id, !m.present)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer transition ${
                        m.present
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                          : 'bg-white/[0.04] text-zinc-400 border-white/10 hover:text-white'
                      }`}
                    >
                      {m.present ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                      {m.present ? 'Present' : 'Absent'}
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

