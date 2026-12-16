import { useRef, useState, type ChangeEvent } from 'react';
import { CheckCircle2, ImageUp, ShieldAlert } from 'lucide-react';
import { ApiError, uploadScreenshot } from '../lib/api';
import { Button, ProgressBar, StatusBadge } from './ui';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 512000; // 500 KB

export interface ScreenshotUploaderProps {
  sessionToken: string;
  uploaded: number;
  remaining: number;
  onUploaded: (newRemaining: number) => void;
  onAuthFailure: (message: string) => void;
}

export function ScreenshotUploader({
  sessionToken,
  uploaded,
  remaining,
  onUploaded,
  onAuthFailure,
}: ScreenshotUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setErrorMsg(null);
    setSuccessMsg(null);
    const file = event.target.files?.[0] || null;
    if (!file) {
      setSelectedFile(null);
      return;
    }

    if (!ALLOWED_TYPES.includes(file.type)) {
      setSelectedFile(null);
      setErrorMsg('Only JPEG, PNG, and WebP images are allowed.');
      return;
    }

    if (file.size > MAX_BYTES) {
      setSelectedFile(null);
      setErrorMsg('Image exceeds the 500 KB maximum file size.');
      return;
    }

    setSelectedFile(file);
  }

  async function handleUpload() {
    if (!selectedFile || remaining <= 0) return;

    setIsUploading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setProgress(35);

    try {
      const result = await uploadScreenshot(sessionToken, selectedFile);
      setProgress(100);
      setSelectedFile(null);
      if (inputRef.current) inputRef.current.value = '';
      setSuccessMsg(`Screenshot uploaded successfully (${result.screenshotsRemaining} remaining).`);
      onUploaded(result.screenshotsRemaining);
    } catch (err) {
      setProgress(0);
      if (err instanceof ApiError) {
        if (err.status === 401 || err.status === 403) {
          onAuthFailure(err.message);
          return;
        }
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Unable to upload screenshot right now.');
      }
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Evidence Screenshots</h3>
          <p className="text-xs text-zinc-400">
            JPEG, PNG, or WebP &middot; max 500 KB each &middot; max 2 per team
          </p>
        </div>
        <StatusBadge tone={remaining > 0 ? 'info' : 'completed'}>
          {uploaded}/2 uploaded &middot; {remaining} left
        </StatusBadge>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-300"
        >
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-300"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={remaining <= 0 || isUploading}
          onChange={handleFileChange}
          className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border file:border-white/15 file:bg-white/[0.06] file:px-3 file:py-2 file:text-xs file:font-medium file:text-zinc-200 hover:file:bg-white/[0.12] disabled:opacity-50"
        />
        <Button
          type="button"
          variant="secondary"
          disabled={!selectedFile || remaining <= 0}
          isLoading={isUploading}
          onClick={handleUpload}
          className="shrink-0"
        >
          <ImageUp className="w-4 h-4" aria-hidden="true" />
          {isUploading ? 'Uploading...' : 'Upload'}
        </Button>
      </div>

      {isUploading && <ProgressBar value={progress} />}
    </div>
  );
}

