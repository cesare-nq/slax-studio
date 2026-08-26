'use client';

import { ArrowLeft, AudioWaveform, CalendarClock, Github, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

type SharedTrackData = {
  id: string;
  name: string;
  duration: number;
  createdAt: string;
  expiresAt: string;
};

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function formatRemaining(expiresAt: string) {
  const remaining = Math.max(0, Date.parse(expiresAt) - Date.now());
  const days = Math.floor(remaining / 86_400_000);
  const hours = Math.floor((remaining % 86_400_000) / 3_600_000);
  const minutes = Math.floor((remaining % 3_600_000) / 60_000);
  if (days) return `${days}d ${hours}h remaining`;
  if (hours) return `${hours}h ${minutes}m remaining`;
  return `${minutes}m remaining`;
}

export function SharedTrack({ id }: { id: string }) {
  const [track, setTrack] = useState<SharedTrackData | null>(null);
  const [error, setError] = useState('');
  const [, updateClock] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/shares/${id}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as SharedTrackData & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Share unavailable');
        setTrack(body);
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setError(reason instanceof Error ? reason.message : 'Share unavailable');
      });
    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    const interval = window.setInterval(() => updateClock((value) => value + 1), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const expiration = useMemo(() => {
    if (!track) return null;
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(track.expiresAt));
  }, [track]);

  return (
    <main className="shared-shell">
      <header className="shared-header">
        <Link className="brand-lockup shared-brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            {[11, 22, 34, 18, 28].map((height, index) => <span key={index} style={{ height }} />)}
          </span>
          <span className="brand-copy"><strong>SLAX</strong><span>STUDIO</span></span>
        </Link>
        <a className="github-bubble" href="https://github.com/cesare-nq" target="_blank" rel="noreferrer">
          <Github size={15} />
          <span>cesare.nq</span>
        </a>
      </header>

      <section className="shared-card panel-surface">
        {!track && !error && (
          <div className="shared-state"><LoaderCircle className="spin" size={23} /><span>Loading audio</span></div>
        )}
        {error && (
          <div className="shared-state shared-error">
            <AudioWaveform size={24} />
            <strong>{error}</strong>
            <Link className="button button-ghost" href="/"><ArrowLeft size={14} /> Open SLAX STUDIO</Link>
          </div>
        )}
        {track && (
          <>
            <div className="shared-art"><AudioWaveform size={34} /></div>
            <div className="shared-title">
              <span>SHARED AUDIO</span>
              <h1>{track.name}</h1>
              <small>{formatDuration(track.duration)}</small>
            </div>
            <audio className="shared-player" controls preload="metadata" src={`/api/shares/${id}/audio`} />
            <div className="share-expiration">
              <CalendarClock size={15} />
              <div>
                <strong>Expires {expiration}</strong>
                <span>{formatRemaining(track.expiresAt)}</span>
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
