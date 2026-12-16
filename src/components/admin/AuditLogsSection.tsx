import { useCallback, useEffect, useState } from 'react';
import { Button, Card } from '../ui';
import { adminApi, type AdminAuditLog, type AdminTeam } from '../../lib/adminApi';

interface AuditLogsSectionProps {
  jwt: string;
  teams: AdminTeam[];
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function AuditLogsSection({ jwt, teams, notify }: AuditLogsSectionProps) {
  const [logs, setLogs] = useState<AdminAuditLog[]>([]);
  const [teamFilter, setTeamFilter] = useState('');
  const [eventFilter, setEventFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.listAuditLogs(jwt, {
        teamId: teamFilter || undefined,
        eventType: eventFilter.trim() || undefined,
        page,
        limit: 25,
      });
      setLogs(res.logs);
      setTotalPages(res.totalPages);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [jwt, teamFilter, eventFilter, page, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select
          value={teamFilter}
          onChange={(e) => {
            setTeamFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl bg-[#070910] border border-white/10 px-3 py-2 text-xs text-white"
        >
          <option value="">All teams</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.teamCode || '—'} · {t.teamName}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={eventFilter}
          onChange={(e) => {
            setEventFilter(e.target.value);
            setPage(1);
          }}
          placeholder="Filter by event_type..."
          className="rounded-xl bg-[#070910] border border-white/10 px-3 py-2 text-xs text-white placeholder-zinc-500"
        />
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-white/[0.02] font-mono uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Team</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3">Admin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-zinc-400">Loading logs...</td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-zinc-500">No audit logs found.</td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-zinc-400 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-mono text-cyan-300">{l.eventType}</td>
                    <td className="px-4 py-3 font-mono text-zinc-300">{l.teamCode || '—'}</td>
                    <td className="px-4 py-3 text-zinc-300">{l.description || '—'}</td>
                    <td className="px-4 py-3 font-mono text-zinc-500">
                      {l.adminAction || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex items-center justify-end gap-3 text-xs text-zinc-400">
        <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 text-xs">
          Prev
        </Button>
        <span className="font-mono">
          Page {page} / {totalPages}
        </span>
        <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 text-xs">
          Next
        </Button>
      </div>
    </div>
  );
}

