import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Card } from '../ui';
import { adminApi, type AdminScreenshot, type AdminTeam } from '../../lib/adminApi';

interface ScreenshotsSectionProps {
  jwt: string;
  teams: AdminTeam[];
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function ScreenshotsSection({ jwt, teams, notify }: ScreenshotsSectionProps) {
  const [teamFilter, setTeamFilter] = useState('');
  const [shots, setShots] = useState<AdminScreenshot[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.listScreenshots(jwt, teamFilter || undefined);
      setShots(res.screenshots);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load screenshots.');
    } finally {
      setLoading(false);
    }
  }, [jwt, teamFilter, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          value={teamFilter}
          onChange={(e) => setTeamFilter(e.target.value)}
          className="rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2 text-sm text-white"
        >
          <option value="">All teams</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.teamCode || '—'} · {t.teamName}
            </option>
          ))}
        </select>
        <Button variant="secondary" onClick={() => void load()} isLoading={loading} className="text-xs py-2">
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Signed URLs
        </Button>
      </div>

      {shots.length === 0 ? (
        <Card className="p-10 text-center text-xs text-zinc-500">
          {loading ? 'Loading screenshots...' : 'No screenshots uploaded yet.'}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {shots.map((s) => (
            <Card key={s.id} className="p-4 space-y-3">
              {s.signedUrl ? (
                <a href={s.signedUrl} target="_blank" rel="noreferrer" className="block">
                  <img
                    src={s.signedUrl}
                    alt={`Screenshot from ${s.teamCode || s.teamName || 'team'}`}
                    className="w-full h-44 object-cover rounded-xl border border-white/10 bg-[#070910]"
                  />
                </a>
              ) : (
                <div className="h-44 rounded-xl border border-white/10 bg-[#070910] flex items-center justify-center text-xs text-zinc-500">
                  Signed URL unavailable
                </div>
              )}
              <div className="space-y-1 text-xs">
                <div className="font-medium text-white">
                  <span className="font-mono text-cyan-300 mr-1.5">{s.teamCode || '—'}</span>
                  {s.teamName}
                </div>
                <div className="text-zinc-500 font-mono">
                  {s.mimeType} &middot; {(s.fileSizeBytes / 1024).toFixed(1)} KB
                </div>
                <div className="text-zinc-500">
                  {new Date(s.createdAt).toLocaleString()}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

