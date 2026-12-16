import { useState, type FormEvent } from 'react';
import { Building2, Plus } from 'lucide-react';
import { Button, Card, Input, StatusBadge } from '../ui';
import { adminApi, type AdminHall, type AdminTeam } from '../../lib/adminApi';

interface HallsSectionProps {
  jwt: string;
  halls: AdminHall[];
  teams: AdminTeam[];
  onRefresh: () => Promise<void>;
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function HallsSection({ jwt, halls, teams, onRefresh, notify }: HallsSectionProps) {
  const [hallName, setHallName] = useState('');
  const [capacity, setCapacity] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [selectedHallId, setSelectedHallId] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleCreateHall(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const cap = capacity.trim() ? Number(capacity) : null;
      await adminApi.createHall(jwt, { hallName: hallName.trim(), capacity: cap });
      setHallName('');
      setCapacity('');
      notify('success', 'Hall created.');
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create hall.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleHall(hall: AdminHall) {
    try {
      await adminApi.updateHall(jwt, hall.id, { isActive: !hall.isActive });
      notify('success', `${hall.hallName} ${hall.isActive ? 'deactivated' : 'activated'}.`);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update hall.');
    }
  }

  async function handleAssign(e: FormEvent) {
    e.preventDefault();
    if (!selectedTeamId) return;
    setBusy(true);
    try {
      await adminApi.assignTeamHall(jwt, selectedTeamId, selectedHallId || null);
      notify('success', 'Team hall assignment updated.');
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to assign hall.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-6">
          <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2">
            <Plus className="w-4 h-4 text-cyan-400" />
            Create Hall
          </h3>
          <form onSubmit={(e) => void handleCreateHall(e)} className="space-y-3">
            <Input
              label="Hall Name"
              placeholder="e.g. Lab 1"
              value={hallName}
              onChange={(e) => setHallName(e.target.value)}
              required
            />
            <Input
              label="Capacity (leave empty for unlimited)"
              type="number"
              min={1}
              placeholder="Unlimited"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
            <Button type="submit" isLoading={busy}>Create Hall</Button>
          </form>
        </Card>

        <Card className="p-6">
          <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-violet-400" />
            Assign / Move Team
          </h3>
          <form onSubmit={(e) => void handleAssign(e)} className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-zinc-300 mb-1.5">Team</label>
              <select
                value={selectedTeamId}
                onChange={(e) => setSelectedTeamId(e.target.value)}
                required
                className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white"
              >
                <option value="">Select team...</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.teamCode || '—'} · {t.teamName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-zinc-300 mb-1.5">Target Hall</label>
              <select
                value={selectedHallId}
                onChange={(e) => setSelectedHallId(e.target.value)}
                className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white"
              >
                <option value="">Unassign</option>
                {halls.filter((h) => h.isActive).map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.hallName} ({h.assignedTeams}/{h.capacity ?? '∞'})
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="secondary" isLoading={busy}>Update Assignment</Button>
          </form>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {halls.length === 0 ? (
          <Card className="p-8 text-center text-xs text-zinc-500 md:col-span-2 xl:col-span-3">
            No halls created yet.
          </Card>
        ) : (
          halls.map((h) => (
            <Card key={h.id} className="p-5 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="text-base font-semibold text-white">{h.hallName}</h4>
                  <p className="mt-1 text-xs font-mono text-zinc-400">
                    Assigned: {h.assignedTeams} / {h.capacity ?? '∞'}
                  </p>
                </div>
                <StatusBadge tone={h.isActive ? 'active' : 'locked'}>
                  {h.isActive ? 'Active' : 'Inactive'}
                </StatusBadge>
              </div>
              <Button variant="secondary" onClick={() => void handleToggleHall(h)} className="text-xs py-2">
                {h.isActive ? 'Deactivate' : 'Activate'}
              </Button>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}

