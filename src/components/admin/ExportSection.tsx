import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button, Card } from '../ui';
import { adminApi, type AdminHall, type AdminTeam } from '../../lib/adminApi';
import { downloadCsv } from '../../lib/csvExport';

interface ExportSectionProps {
  jwt: string;
  teams: AdminTeam[];
  halls: AdminHall[];
  notify: (kind: 'success' | 'error', msg: string) => void;
}

export function ExportSection({ jwt, teams, halls, notify }: ExportSectionProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const hallMap = new Map(halls.map((h) => [h.id, h.hallName]));

  function exportTeams() {
    downloadCsv(
      'mindlock-teams.csv',
      ['Team ID', 'Team Name', 'Leader Name', 'Leader Email', 'Members', 'Hall', 'Checked In', 'Status', 'Qualification', 'Final Rank'],
      teams.map((t) => [
        t.teamCode || '',
        t.teamName,
        t.leaderName,
        t.leaderEmail,
        t.memberCount,
        t.hallId ? hallMap.get(t.hallId) || '' : '',
        t.checkedIn ? 'Yes' : 'No',
        t.status,
        t.qualificationStatus,
        t.finalRank ?? '',
      ])
    );
    notify('success', 'Exported mindlock-teams.csv');
  }

  async function exportScores() {
    setBusy('scores');
    try {
      const res = await adminApi.getScores(jwt);
      downloadCsv(
        'mindlock-scores.csv',
        ['Rank', 'Team ID', 'Team Name', 'Status', 'L1 Marks', 'L2 Marks', 'L3 Marks', 'Total Score', 'L1 Attempts', 'L2 Attempts', 'L3 Attempts'],
        res.scores.map((s) => [
          s.rank,
          s.teamCode || '',
          s.teamName,
          s.status,
          s.levels.L1,
          s.levels.L2,
          s.levels.L3,
          s.totalScore,
          s.attemptsUsed.L1,
          s.attemptsUsed.L2,
          s.attemptsUsed.L3,
        ])
      );
      notify('success', 'Exported mindlock-scores.csv');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to export scores.');
    } finally {
      setBusy(null);
    }
  }

  async function exportSubmissions() {
    setBusy('submissions');
    try {
      const res = await adminApi.listSubmissions(jwt);
      downloadCsv(
        'mindlock-submissions.csv',
        ['Submitted At', 'Team ID', 'Team Name', 'Level', 'Attempt', 'Answer', 'Correct', 'Marks'],
        res.submissions.map((s) => [
          s.submittedAt,
          s.teamCode || '',
          s.teamName || '',
          s.levelId,
          s.attemptNumber,
          s.answer,
          s.isCorrect ? 'Yes' : 'No',
          s.marksAwarded,
        ])
      );
      notify('success', 'Exported mindlock-submissions.csv');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to export submissions.');
    } finally {
      setBusy(null);
    }
  }

  const exports = [
    { id: 'teams', title: 'Teams & Attendance Report', desc: 'Team IDs, leaders, halls, check-in status, qualification & final ranks.', action: exportTeams },
    { id: 'scores', title: 'Scores & Rankings Report', desc: 'Ranked team-wise L1, L2, L3 marks, attempts used, and total scores.', action: () => void exportScores() },
    { id: 'submissions', title: 'Submissions Report', desc: 'All participant answers, attempt numbers, correctness, marks, and timestamps.', action: () => void exportSubmissions() },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {exports.map((e) => (
        <Card key={e.id} className="p-6 flex flex-col justify-between gap-5">
          <div>
            <h3 className="text-base font-semibold text-white">{e.title}</h3>
            <p className="mt-2 text-xs text-zinc-400 leading-relaxed">{e.desc}</p>
          </div>
          <Button variant="secondary" isLoading={busy === e.id} onClick={e.action}>
            <Download className="w-4 h-4" />
            Download CSV
          </Button>
        </Card>
      ))}
    </div>
  );
}

