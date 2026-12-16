import { useState, type FormEvent } from 'react';
import { KeyRound, Plus, Search, Unlock, X } from 'lucide-react';
import { Button, Card, Input, StatusBadge } from '../ui';
import { adminApi, type AdminHall, type AdminTeam, type AssignCredentialsResponse } from '../../lib/adminApi';

interface TeamsSectionProps {
  jwt: string;
  teams: AdminTeam[];
  halls: AdminHall[];
  onRefresh: () => Promise<void>;
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function TeamsSection({ jwt, teams, halls, onRefresh, notify }: TeamsSectionProps) {
  const [search, setSearch] = useState('');
  const [showRegister, setShowRegister] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [issuedCreds, setIssuedCreds] = useState<AssignCredentialsResponse | null>(null);

  const [teamName, setTeamName] = useState('');
  const [leaderName, setLeaderName] = useState('');
  const [leaderEmail, setLeaderEmail] = useState('');
  const [memberCount, setMemberCount] = useState(1);
  const [members, setMembers] = useState<Array<{ name: string; email: string }>>([
    { name: '', email: '' },
  ]);

  const hallNameById = new Map(halls.map((h) => [h.id, h.hallName]));

  function handleMemberCountChange(count: number) {
    setMemberCount(count);
    setMembers((prev) => {
      const next = prev.slice(0, count);
      while (next.length < count) {
        next.push({ name: '', email: '' });
      }
      return next;
    });
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setBusyId('register');
    try {
      const filledMembers = members.map((m, idx) =>
        idx === 0
          ? { name: m.name.trim() || leaderName.trim(), email: m.email.trim() || leaderEmail.trim() }
          : { name: m.name.trim(), email: m.email.trim() }
      );
      await adminApi.registerTeam(jwt, {
        teamName: teamName.trim(),
        leaderName: leaderName.trim(),
        leaderEmail: leaderEmail.trim(),
        memberCount,
        members: filledMembers,
      });
      notify('success', `Registered team "${teamName.trim()}".`);
      setTeamName('');
      setLeaderName('');
      setLeaderEmail('');
      handleMemberCountChange(1);
      setShowRegister(false);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to register team.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAssign(team: AdminTeam) {
    if (team.credentialsAssigned) {
      const ok = window.confirm(`Reissue a new access code for ${team.teamCode}? The old code will stop working.`);
      if (!ok) return;
    }
    setBusyId(team.id);
    try {
      const res = await adminApi.assignCredentials(jwt, team.id, team.credentialsAssigned);
      setIssuedCreds(res);
      notify('success', `Credentials ${res.reissued ? 'reissued' : 'assigned'} for ${res.teamCode}.`);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to assign credentials.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnlock(team: AdminTeam) {
    const reason = window.prompt(`Reason for unlocking ${team.teamCode || team.teamName}:`, 'Organiser recovery');
    if (!reason || !reason.trim()) return;
    setBusyId(team.id);
    try {
      await adminApi.unlockTeam(jwt, team.id, reason.trim());
      notify('success', `Unlocked ${team.teamCode || team.teamName}.`);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to unlock team.');
    } finally {
      setBusyId(null);
    }
  }

  const filtered = teams.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      t.teamName.toLowerCase().includes(q) ||
      (t.teamCode || '').toLowerCase().includes(q) ||
      t.leaderName.toLowerCase().includes(q) ||
      t.leaderEmail.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search teams, ID, leader..."
            className="w-full rounded-xl bg-[#070910] border border-white/10 pl-9 pr-3 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
          />
        </div>
        <Button onClick={() => setShowRegister((prev) => !prev)}>
          <Plus className="w-4 h-4" aria-hidden="true" />
          {showRegister ? 'Close Form' : 'Register Team'}
        </Button>
      </div>

      {issuedCreds && (
        <Card glow="cyan" className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-cyan-300">
              One-Time Credentials ({issuedCreds.reissued ? 'Reissued' : 'Assigned'})
            </span>
            <p className="text-sm text-zinc-200">
              Team ID: <strong className="font-mono text-white">{issuedCreds.teamCode}</strong> &middot; Access Code:{' '}
              <strong className="font-mono text-cyan-300">{issuedCreds.accessCode}</strong>
            </p>
            <p className="text-xs text-zinc-500">Copy this now — it will not be shown again.</p>
          </div>
          <Button variant="ghost" onClick={() => setIssuedCreds(null)} aria-label="Dismiss credentials">
            <X className="w-4 h-4" />
          </Button>
        </Card>
      )}

      {showRegister && (
        <Card glow="violet" className="p-6">
          <h3 className="text-base font-semibold text-white mb-4">Register New Team</h3>
          <form onSubmit={(e) => void handleRegister(e)} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input label="Team Name" value={teamName} onChange={(e) => setTeamName(e.target.value)} required />
              <div>
                <label className="block text-sm font-medium text-zinc-300 mb-1.5">Team Size</label>
                <select
                  value={memberCount}
                  onChange={(e) => handleMemberCountChange(Number(e.target.value))}
                  className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>{n} member{n > 1 ? 's' : ''}</option>
                  ))}
                </select>
              </div>
              <Input label="Leader Name" value={leaderName} onChange={(e) => setLeaderName(e.target.value)} required />
              <Input label="Leader Email" type="email" value={leaderEmail} onChange={(e) => setLeaderEmail(e.target.value)} required />
            </div>

            {memberCount > 1 && (
              <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                <p className="text-xs font-mono uppercase tracking-[0.18em] text-zinc-400">Additional Members</p>
                {members.slice(1).map((m, i) => (
                  <div key={i} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <Input
                      placeholder={`Member ${i + 2} Name`}
                      value={m.name}
                      onChange={(e) => {
                        const next = [...members];
                        next[i + 1] = { ...next[i + 1], name: e.target.value };
                        setMembers(next);
                      }}
                      required
                    />
                    <Input
                      type="email"
                      placeholder={`Member ${i + 2} Email`}
                      value={m.email}
                      onChange={(e) => {
                        const next = [...members];
                        next[i + 1] = { ...next[i + 1], email: e.target.value };
                        setMembers(next);
                      }}
                      required
                    />
                  </div>
                ))}
              </div>
            )}

            <Button type="submit" isLoading={busyId === 'register'}>
              Register Team
            </Button>
          </form>
        </Card>
      )}

      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-white/[0.08] bg-white/[0.02] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-4 py-3">Team ID</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Leader</th>
                <th className="px-4 py-3">Size</th>
                <th className="px-4 py-3">Hall</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Creds</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-xs text-zinc-500">
                    No teams found.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-cyan-300">{t.teamCode || '—'}</td>
                    <td className="px-4 py-3 font-medium text-white">{t.teamName}</td>
                    <td className="px-4 py-3 text-xs text-zinc-300">
                      <div>{t.leaderName}</div>
                      <div className="text-zinc-500">{t.leaderEmail}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-zinc-300">{t.memberCount}</td>
                    <td className="px-4 py-3 text-xs text-zinc-400">
                      {t.hallId ? hallNameById.get(t.hallId) || 'Assigned' : 'Unassigned'}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        tone={
                          t.status === 'active'
                            ? 'active'
                            : t.status === 'locked'
                              ? 'eliminated'
                              : t.status === 'completed'
                                ? 'completed'
                                : 'pending'
                        }
                      >
                        {t.status}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-xs text-zinc-400">
                      {t.credentialsAssigned ? 'Assigned' : 'Pending'}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <Button
                        variant="secondary"
                        isLoading={busyId === t.id}
                        onClick={() => void handleAssign(t)}
                        className="px-2.5 py-1.5 text-xs"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {t.credentialsAssigned ? 'Reissue' : 'Assign'}
                      </Button>
                      {t.status === 'locked' && (
                        <Button
                          variant="ghost"
                          onClick={() => void handleUnlock(t)}
                          className="px-2.5 py-1.5 text-xs text-emerald-300 hover:text-emerald-200"
                        >
                          <Unlock className="w-3.5 h-3.5" />
                          Unlock
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

