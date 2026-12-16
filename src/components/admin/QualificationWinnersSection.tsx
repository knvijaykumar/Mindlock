import { useState, type FormEvent } from 'react';
import { Trophy } from 'lucide-react';
import { Button, Card, StatusBadge } from '../ui';
import { adminApi, type AdminTeam } from '../../lib/adminApi';

interface QualificationWinnersSectionProps {
  jwt: string;
  teams: AdminTeam[];
  onRefresh: () => Promise<void>;
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function QualificationWinnersSection({
  jwt,
  teams,
  onRefresh,
  notify,
}: QualificationWinnersSectionProps) {
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [status, setStatus] = useState<'pending' | 'qualified' | 'eliminated'>('qualified');
  const [reason, setReason] = useState('');

  const [winnerRows, setWinnerRows] = useState<Array<{ teamId: string; rank: number }>>([
    { teamId: '', rank: 1 },
  ]);
  const [confirmDeclare, setConfirmDeclare] = useState(false);
  const [overrideExisting, setOverrideExisting] = useState(false);
  const [busy, setBusy] = useState(false);

  const qualifiedTeams = teams.filter((t) => t.qualificationStatus === 'qualified');
  const currentWinners = teams
    .filter((t) => t.finalRank !== null)
    .sort((a, b) => (a.finalRank || 0) - (b.finalRank || 0));

  async function handleQualification(e: FormEvent) {
    e.preventDefault();
    if (!selectedTeamId || !reason.trim()) return;
    setBusy(true);
    try {
      await adminApi.updateQualification(jwt, selectedTeamId, status, reason.trim());
      setReason('');
      notify('success', `Qualification updated to ${status}.`);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update qualification.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeclareWinners(e: FormEvent) {
    e.preventDefault();
    const cleaned = winnerRows.filter((w) => w.teamId);
    if (cleaned.length === 0) {
      notify('error', 'Select at least one qualified team.');
      return;
    }
    setBusy(true);
    try {
      await adminApi.declareWinners(jwt, cleaned, confirmDeclare, overrideExisting);
      setConfirmDeclare(false);
      setOverrideExisting(false);
      notify('success', 'Winners declared successfully.');
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to declare winners.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-6">
          <h3 className="text-sm font-semibold text-white mb-4">Manual Qualification Control</h3>
          <form onSubmit={(e) => void handleQualification(e)} className="space-y-3">
            <select
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
              required
              className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white"
            >
              <option value="">Select team...</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.teamCode || '—'} · {t.teamName} ({t.qualificationStatus})
                </option>
              ))}
            </select>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as 'pending' | 'qualified' | 'eliminated')}
              className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white"
            >
              <option value="pending">Pending</option>
              <option value="qualified">Qualified</option>
              <option value="eliminated">Eliminated</option>
            </select>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Required reason for this decision..."
              required
              className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500"
            />
            <Button type="submit" isLoading={busy}>Update Qualification</Button>
          </form>
        </Card>

        <Card className="p-6">
          <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-300" />
            Declare Final Winners
          </h3>
          <form onSubmit={(e) => void handleDeclareWinners(e)} className="space-y-3">
            {winnerRows.map((row, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  type="number"
                  min={1}
                  value={row.rank}
                  onChange={(e) => {
                    const next = [...winnerRows];
                    next[idx] = { ...next[idx], rank: Number(e.target.value) };
                    setWinnerRows(next);
                  }}
                  className="w-20 rounded-xl bg-[#070910] border border-white/10 px-3 py-2 text-sm font-mono text-white"
                />
                <select
                  value={row.teamId}
                  onChange={(e) => {
                    const next = [...winnerRows];
                    next[idx] = { ...next[idx], teamId: e.target.value };
                    setWinnerRows(next);
                  }}
                  className="flex-1 rounded-xl bg-[#070910] border border-white/10 px-3 py-2 text-sm text-white"
                >
                  <option value="">Select qualified team...</option>
                  {qualifiedTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.teamCode || '—'} · {t.teamName}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                setWinnerRows((prev) => [...prev, { teamId: '', rank: prev.length + 1 }])
              }
              className="text-xs px-2 py-1"
            >
              + Add Position
            </Button>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={confirmDeclare}
                onChange={(e) => setConfirmDeclare(e.target.checked)}
              />
              I confirm declaring these official winner positions
            </label>
            {currentWinners.length > 0 && (
              <label className="flex items-center gap-2 text-xs text-amber-300">
                <input
                  type="checkbox"
                  checked={overrideExisting}
                  onChange={(e) => setOverrideExisting(e.target.checked)}
                />
                Override previously declared winners (audited)
              </label>
            )}
            <Button type="submit" isLoading={busy} disabled={!confirmDeclare}>
              Declare Winners
            </Button>
          </form>
        </Card>
      </div>

      {currentWinners.length > 0 && (
        <Card glow="violet" className="p-6">
          <h3 className="text-sm font-semibold text-white mb-4">Official Declared Winners</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {currentWinners.map((w) => (
              <div
                key={w.id}
                className="rounded-xl bg-[#070910] border border-violet-400/30 px-4 py-3 flex items-center justify-between"
              >
                <div>
                  <span className="text-[11px] font-mono text-amber-300">RANK #{w.finalRank}</span>
                  <div className="text-sm font-semibold text-white">{w.teamName}</div>
                  <div className="text-xs font-mono text-cyan-300">{w.teamCode}</div>
                </div>
                <StatusBadge tone="qualified">Winner</StatusBadge>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

