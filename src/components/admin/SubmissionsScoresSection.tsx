import { useCallback, useEffect, useState } from 'react';
import { Card, StatusBadge } from '../ui';
import {
  adminApi,
  type AdminScoreRow,
  type AdminSubmission,
  type AdminTeam,
} from '../../lib/adminApi';

interface SubmissionsScoresSectionProps {
  jwt: string;
  teams: AdminTeam[];
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function SubmissionsScoresSection({ jwt, teams, notify }: SubmissionsScoresSectionProps) {
  const [tab, setTab] = useState<'scores' | 'submissions'>('scores');
  const [scores, setScores] = useState<AdminScoreRow[]>([]);
  const [submissions, setSubmissions] = useState<AdminSubmission[]>([]);
  const [teamFilter, setTeamFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [sc, sb] = await Promise.all([
        adminApi.getScores(jwt),
        adminApi.listSubmissions(jwt, {
          teamId: teamFilter || undefined,
          levelId: levelFilter || undefined,
        }),
      ]);
      setScores(sc.scores);
      setSubmissions(sb.submissions);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load scores/submissions.');
    } finally {
      setLoading(false);
    }
  }, [jwt, teamFilter, levelFilter, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-[#070910] border border-white/10 p-1">
          <button
            type="button"
            onClick={() => setTab('scores')}
            className={`rounded-lg px-4 py-1.5 text-xs font-medium cursor-pointer transition ${
              tab === 'scores' ? 'bg-violet-600/30 text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Scores & Rankings
          </button>
          <button
            type="button"
            onClick={() => setTab('submissions')}
            className={`rounded-lg px-4 py-1.5 text-xs font-medium cursor-pointer transition ${
              tab === 'submissions' ? 'bg-violet-600/30 text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Live Submissions ({submissions.length})
          </button>
        </div>

        {tab === 'submissions' && (
          <div className="flex flex-wrap gap-2">
            <select
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
              className="rounded-xl bg-[#070910] border border-white/10 px-3 py-1.5 text-xs text-white"
            >
              <option value="">All teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.teamCode || '—'} · {t.teamName}
                </option>
              ))}
            </select>
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="rounded-xl bg-[#070910] border border-white/10 px-3 py-1.5 text-xs text-white"
            >
              <option value="">All levels</option>
              <option value="L1">L1</option>
              <option value="L2">L2</option>
              <option value="L3">L3</option>
            </select>
          </div>
        )}
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-xs text-zinc-400">Loading...</div>
          ) : tab === 'scores' ? (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/[0.08] bg-white/[0.02] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3">L1 (30)</th>
                  <th className="px-4 py-3">L2 (40)</th>
                  <th className="px-4 py-3">L3 (30)</th>
                  <th className="px-4 py-3">Total (100)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {scores.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-zinc-500">
                      No teams scored yet.
                    </td>
                  </tr>
                ) : (
                  scores.map((s) => (
                    <tr key={s.teamId} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-mono text-zinc-400">#{s.rank}</td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-cyan-300 mr-2">{s.teamCode || '—'}</span>
                        <span className="text-white font-medium">{s.teamName}</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-300">
                        {s.levels.L1} <span className="text-zinc-600 text-xs">({s.attemptsUsed.L1})</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-300">
                        {s.levels.L2} <span className="text-zinc-600 text-xs">({s.attemptsUsed.L2})</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-300">
                        {s.levels.L3} <span className="text-zinc-600 text-xs">({s.attemptsUsed.L3})</span>
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-white">{s.totalScore}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/[0.08] bg-white/[0.02] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3">Level</th>
                  <th className="px-4 py-3">Attempt</th>
                  <th className="px-4 py-3">Answer</th>
                  <th className="px-4 py-3">Result</th>
                  <th className="px-4 py-3">Marks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {submissions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-xs text-zinc-500">
                      No submissions found.
                    </td>
                  </tr>
                ) : (
                  submissions.map((s) => (
                    <tr key={s.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 text-xs font-mono text-zinc-400 whitespace-nowrap">
                        {new Date(s.submittedAt).toLocaleTimeString()}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="font-mono text-cyan-300 mr-1.5">{s.teamCode || '—'}</span>
                        <span className="text-zinc-200">{s.teamName}</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-300">{s.levelId}</td>
                      <td className="px-4 py-3 font-mono text-zinc-400">#{s.attemptNumber}</td>
                      <td className="px-4 py-3 text-xs font-mono text-white">{s.answer}</td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={s.isCorrect ? 'completed' : 'eliminated'}>
                          {s.isCorrect ? 'Correct' : 'Wrong'}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-white">{s.marksAwarded}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
}

