import { useState, type FormEvent } from 'react';
import { Power, Save, Trash2 } from 'lucide-react';
import { Button, Card, Input, StatusBadge } from '../ui';
import { adminApi, type AdminLevel } from '../../lib/adminApi';

interface LevelsSectionProps {
  jwt: string;
  levels: AdminLevel[];
  onRefresh: () => Promise<void>;
  notify: (kind: 'success' | 'error', msg: string) => void;
}

const LEVEL_IDS: Array<'L1' | 'L2' | 'L3'> = ['L1', 'L2', 'L3'];

function toLocalInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const offset = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 16);
}

export function LevelsSection({ jwt, levels, onRefresh, notify }: LevelsSectionProps) {
  const [selectedId, setSelectedId] = useState<'L1' | 'L2' | 'L3'>('L1');
  const current = levels.find((l) => l.levelId === selectedId);

  const [levelName, setLevelName] = useState(current?.levelName || selectedId);
  const [startTime, setStartTime] = useState(toLocalInput(current?.startTime));
  const [endTime, setEndTime] = useState(toLocalInput(current?.endTime));
  const [durationMinutes, setDurationMinutes] = useState(current?.durationMinutes || 30);
  const [maxAttempts, setMaxAttempts] = useState(current?.maxAttempts || 5);
  const [isActive, setIsActive] = useState(current?.isActive || false);

  const [qTitle, setQTitle] = useState(current?.question?.title || '');
  const [qDesc, setQDesc] = useState(current?.question?.description || '');
  const [qAnswer, setQAnswer] = useState(current?.question?.correctAnswer || '');
  const [busy, setBusy] = useState(false);

  function selectLevel(id: 'L1' | 'L2' | 'L3') {
    setSelectedId(id);
    const l = levels.find((x) => x.levelId === id);
    setLevelName(l?.levelName || id);
    setStartTime(toLocalInput(l?.startTime));
    setEndTime(toLocalInput(l?.endTime));
    setDurationMinutes(l?.durationMinutes || 30);
    setMaxAttempts(l?.maxAttempts || 5);
    setIsActive(l?.isActive || false);
    setQTitle(l?.question?.title || '');
    setQDesc(l?.question?.description || '');
    setQAnswer(l?.question?.correctAnswer || '');
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.configureLevel(jwt, selectedId, {
        levelName: levelName.trim(),
        startTime: new Date(startTime).toISOString(),
        endTime: new Date(endTime).toISOString(),
        durationMinutes: Number(durationMinutes),
        maxAttempts: Number(maxAttempts),
        isActive,
      });
      notify('success', `${selectedId} settings saved.`);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save level settings.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle() {
    if (!current) {
      notify('error', `Save ${selectedId} settings first before activating.`);
      return;
    }
    try {
      await adminApi.toggleLevelActive(jwt, selectedId, !current.isActive);
      notify('success', `${selectedId} ${current.isActive ? 'deactivated' : 'activated'}.`);
      setIsActive(!current.isActive);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to toggle level.');
    }
  }

  async function handleSaveQuestion(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.saveQuestion(jwt, selectedId, {
        questionTitle: qTitle.trim(),
        questionDescription: qDesc.trim(),
        correctAnswer: qAnswer.trim(),
      });
      notify('success', `${selectedId} question saved.`);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save question.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteQuestion() {
    if (!window.confirm(`Delete the question for ${selectedId}?`)) return;
    try {
      await adminApi.deleteQuestion(jwt, selectedId);
      setQTitle('');
      setQDesc('');
      setQAnswer('');
      notify('success', `${selectedId} question deleted.`);
      await onRefresh();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete question.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {LEVEL_IDS.map((id) => {
          const l = levels.find((x) => x.levelId === id);
          return (
            <button
              key={id}
              type="button"
              onClick={() => selectLevel(id)}
              className={`rounded-xl border px-4 py-2 text-xs font-mono font-semibold cursor-pointer transition flex items-center gap-2 ${
                selectedId === id
                  ? 'bg-violet-600/25 border-violet-400/50 text-white'
                  : 'bg-[#070910] border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              {id}
              <StatusBadge tone={l?.isActive ? 'active' : 'locked'}>
                {l?.isActive ? 'ON' : 'OFF'}
              </StatusBadge>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">{selectedId} Settings & Timer</h3>
            <Button variant="secondary" onClick={() => void handleToggle()} className="text-xs py-1.5 px-3">
              <Power className="w-3.5 h-3.5" />
              {current?.isActive ? 'Deactivate' : 'Activate'}
            </Button>
          </div>
          <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-3">
            <Input label="Level Name" value={levelName} onChange={(e) => setLevelName(e.target.value)} required />
            <Input label="Start Time" type="datetime-local" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
            <Input label="End Time" type="datetime-local" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Duration (min)" type="number" min={1} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} required />
              <Input label="Max Attempts (1-5)" type="number" min={1} max={5} value={maxAttempts} onChange={(e) => setMaxAttempts(Number(e.target.value))} required />
            </div>
            <Button type="submit" isLoading={busy}>
              <Save className="w-4 h-4" />
              Save Settings
            </Button>
          </form>
        </Card>

        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">{selectedId} Question & Answer</h3>
            {current?.question && (
              <Button variant="danger" onClick={() => void handleDeleteQuestion()} className="text-xs py-1.5 px-3">
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </Button>
            )}
          </div>
          <form onSubmit={(e) => void handleSaveQuestion(e)} className="space-y-3">
            <Input label="Question Title" value={qTitle} onChange={(e) => setQTitle(e.target.value)} required />
            <div>
              <label className="block text-sm font-medium text-zinc-300 mb-1.5">Question Description</label>
              <textarea
                rows={5}
                value={qDesc}
                onChange={(e) => setQDesc(e.target.value)}
                required
                className="w-full rounded-xl bg-[#070910] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
              />
            </div>
            <Input label="Correct Answer (Server-only)" value={qAnswer} onChange={(e) => setQAnswer(e.target.value)} required />
            <Button type="submit" isLoading={busy}>
              <Save className="w-4 h-4" />
              Save Question
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

