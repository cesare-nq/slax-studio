'use client';

import {
  Activity,
  AudioWaveform,
  ChevronDown,
  Crop,
  Download,
  FileAudio,
  Github,
  History as HistoryIcon,
  Link2,
  LoaderCircle,
  MicOff,
  Music,
  Pause,
  Play,
  Redo2,
  Repeat2,
  Scissors,
  Share2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  WandSparkles,
  Waves,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  deleteStoredTrack,
  getLocalUserId,
  getStoredAudio,
  HISTORY_LIMIT,
  listStoredTracks,
  saveStoredTrack,
  updateStoredTrackSettings,
  type StoredTrack,
  type StoredTrackSettings,
} from './audio-history';
import { SharedTrack } from './shared-track';

type EditorState = {
  selectionStart: number;
  selectionEnd: number;
  editStart: number;
  editEnd: number;
  splitMarkers: number[];
};

type WaveformTimelineProps = {
  peaks: number[];
  duration: number;
  currentTime: number;
  editor: EditorState;
  zoom: number;
  onSeek: (time: number) => void;
  onZoomChange: (zoom: number) => void;
  onSelectionChange: (start: number, end: number) => void;
  onSelectionStart: () => void;
};

type LoadAudioOptions = {
  storedTrack?: StoredTrack;
};

const INITIAL_EDITOR: EditorState = {
  selectionStart: 0,
  selectionEnd: 0,
  editStart: 0,
  editEnd: 0,
  splitMarkers: [],
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function formatTime(seconds: number, precise = false) {
  if (!Number.isFinite(seconds)) return precise ? '00:00.000' : '00:00';
  const safeSeconds = Math.max(0, seconds);
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds - minutes * 60;
  const width = precise ? 6 : 2;
  const fractionDigits = precise ? 3 : 0;
  return `${String(minutes).padStart(2, '0')}:${remainder
    .toFixed(fractionDigits)
    .padStart(width, '0')}`;
}

function formatDecibels(decibels: number) {
  if (decibels <= -60) return '-∞ dB';
  return `${decibels > 0 ? '+' : ''}${decibels.toFixed(0)} dB`;
}

function decibelsToGain(decibels: number) {
  return 10 ** (decibels / 20);
}

function getReverbMix(amount: number) {
  const ratio = amount / 100;
  return {
    dry: 1 - ratio * 0.32,
    wet: ratio * 0.72,
  };
}

function createImpulse(context: BaseAudioContext, duration: number, decay: number) {
  const frameCount = Math.max(1, Math.floor(context.sampleRate * duration));
  const impulse = context.createBuffer(2, frameCount, context.sampleRate);
  for (let channel = 0; channel < impulse.numberOfChannels; channel += 1) {
    const data = impulse.getChannelData(channel);
    for (let index = 0; index < frameCount; index += 1) {
      const envelope = (1 - index / frameCount) ** decay;
      data[index] = (Math.random() * 2 - 1) * envelope;
    }
  }
  return impulse;
}

function getWaveformPeaks(buffer: AudioBuffer, count = 1200) {
  const peaks: number[] = [];
  const sampleCount = buffer.length;
  const step = Math.max(1, Math.floor(sampleCount / count));
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
    buffer.getChannelData(index),
  );
  for (let bin = 0; bin < count; bin += 1) {
    const start = bin * step;
    const end = Math.min(sampleCount, start + step);
    let peak = 0;
    for (let sample = start; sample < end; sample += Math.max(1, Math.floor(step / 80))) {
      for (const channel of channels) peak = Math.max(peak, Math.abs(channel[sample] ?? 0));
    }
    peaks.push(peak);
  }
  const max = Math.max(...peaks, 0.001);
  return peaks.map((peak) => Math.min(1, peak / max));
}

function encodeWaveFile(buffer: AudioBuffer) {
  const channels = buffer.numberOfChannels;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = buffer.length * blockAlign;
  const output = new ArrayBuffer(44 + dataSize);
  const view = new DataView(output);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = clamp(buffer.getChannelData(channel)[frame] ?? 0, -1, 1);
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += bytesPerSample;
    }
  }
  return output;
}

function Spectrum({
  analyserRef,
  active,
  reverb,
}: {
  analyserRef: RefObject<AnalyserNode | null>;
  active: boolean;
  reverb: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const levelsRef = useRef<number[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    let animationFrame = 0;
    let frequencyData: Uint8Array<ArrayBuffer> | null = null;
    let levels = levelsRef.current;

    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== width * ratio || canvas.height !== height * ratio) {
        canvas.width = width * ratio;
        canvas.height = height * ratio;
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const analyser = analyserRef.current;
      if (analyser && (!frequencyData || frequencyData.length !== analyser.frequencyBinCount)) {
        frequencyData = new Uint8Array(analyser.frequencyBinCount);
      }
      if (analyser && frequencyData) analyser.getByteFrequencyData(frequencyData);
      const barCount = Math.max(24, Math.floor(width / 14));
      if (levels.length !== barCount) {
        levels = Array.from({ length: barCount }, () => 0);
        levelsRef.current = levels;
      }
      const gap = 4;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);
      const gradient = context.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, '#f4f4f1');
      gradient.addColorStop(0.5, '#a8aaad');
      gradient.addColorStop(1, '#505257');
      context.fillStyle = gradient;
      for (let index = 0; index < barCount; index += 1) {
        const normalizedIndex = index / Math.max(1, barCount - 1);
        const frequencyIndex = frequencyData
          ? Math.min(frequencyData.length - 1, Math.floor(normalizedIndex ** 1.7 * frequencyData.length * 0.72))
          : 0;
        const liveValue = frequencyData ? frequencyData[frequencyIndex] / 255 : 0;
        const target = active && analyser ? liveValue : 0;
        const decay = 0.84 + (reverb / 100) * 0.12;
        levels[index] = active
          ? levels[index] + (target - levels[index]) * 0.48
          : levels[index] * decay;
        const energy = levels[index];
        if (energy < 0.002) continue;
        const barHeight = Math.max(1, energy * (height - 18));
        const x = index * (barWidth + gap);
        context.globalAlpha = active ? 0.95 : 0.82;
        context.fillRect(x, height - barHeight, barWidth, barHeight);
      }
      context.globalAlpha = 1;
      animationFrame = window.requestAnimationFrame(draw);
    };

    draw();
    return () => window.cancelAnimationFrame(animationFrame);
  }, [active, analyserRef, reverb]);

  return <canvas ref={canvasRef} className="spectrum-canvas" aria-label="Live frequency spectrum" />;
}

function WaveformTimeline({
  peaks,
  duration,
  currentTime,
  editor,
  zoom,
  onSeek,
  onZoomChange,
  onSelectionChange,
  onSelectionStart,
}: WaveformTimelineProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<'start' | 'end' | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== width * ratio || canvas.height !== height * ratio) {
        canvas.width = width * ratio;
        canvas.height = height * ratio;
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.strokeStyle = 'rgba(255, 255, 255, 0.045)';
      context.lineWidth = 1;
      for (let line = 0; line <= 12 * zoom; line += 1) {
        const x = (line / (12 * zoom)) * width;
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, height);
        context.stroke();
      }
      const center = height / 2;
      const selectionLeft = (editor.selectionStart / duration) * width;
      const selectionRight = (editor.selectionEnd / duration) * width;

      const drawPeaks = (color: string, alpha: number, clipStart = 0, clipEnd = width) => {
        context.save();
        context.beginPath();
        context.rect(clipStart, 0, Math.max(0, clipEnd - clipStart), height);
        context.clip();
        context.fillStyle = color;
        context.globalAlpha = alpha;
        const step = Math.max(1, Math.floor(width / peaks.length));
        for (let x = 0; x < width; x += step) {
          const peakIndex = Math.min(peaks.length - 1, Math.floor((x / width) * peaks.length));
          const amplitude = Math.max(1.5, peaks[peakIndex] * (height * 0.39));
          context.fillRect(x, center - amplitude, Math.max(1, step - 1), amplitude * 2);
        }
        context.restore();
      };

      drawPeaks('#8f9297', 0.5);
      drawPeaks('#f1f1ee', 0.98, selectionLeft, selectionRight);
      context.globalAlpha = 1;
      context.strokeStyle = 'rgba(255,255,255,0.18)';
      context.beginPath();
      context.moveTo(0, center + 0.5);
      context.lineTo(width, center + 0.5);
      context.stroke();

      for (const marker of editor.splitMarkers) {
        const x = (marker / duration) * width;
        context.strokeStyle = 'rgba(220, 221, 218, 0.5)';
        context.setLineDash([3, 4]);
        context.beginPath();
        context.moveTo(x, 18);
        context.lineTo(x, height - 14);
        context.stroke();
        context.setLineDash([]);
      }

      const playhead = (currentTime / duration) * width;
      context.strokeStyle = '#ffffff';
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(playhead + 0.5, 0);
      context.lineTo(playhead + 0.5, height);
      context.stroke();
    };

    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => observer.disconnect();
  }, [currentTime, duration, editor, peaks, zoom]);

  const timeFromPointer = useCallback(
    (clientX: number) => {
      const content = contentRef.current;
      if (!content) return 0;
      const bounds = content.getBoundingClientRect();
      return clamp(((clientX - bounds.left) / bounds.width) * duration, 0, duration);
    },
    [duration],
  );

  const handleSelectionPointerDown = (
    side: 'start' | 'end',
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    event.stopPropagation();
    dragRef.current = side;
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelectionStart();
  };

  const handleSelectionPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const side = dragRef.current;
    if (!side) return;
    const time = timeFromPointer(event.clientX);
    if (side === 'start') {
      onSelectionChange(Math.min(time, editor.selectionEnd - 0.1), editor.selectionEnd);
    } else {
      onSelectionChange(editor.selectionStart, Math.max(time, editor.selectionStart + 0.1));
    }
  };

  const handleSelectionPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    dragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    event.preventDefault();
    const isHorizontalGesture = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    if (isHorizontalGesture || event.shiftKey) {
      viewport.scrollLeft += isHorizontalGesture ? event.deltaX : event.deltaY;
      return;
    }
    const bounds = viewport.getBoundingClientRect();
    const pointer = clamp(event.clientX - bounds.left, 0, bounds.width);
    const anchor = (viewport.scrollLeft + pointer) / Math.max(1, viewport.scrollWidth);
    const nextZoom = clamp(zoom * Math.exp(-event.deltaY * 0.0025), 1, 8);
    if (Math.abs(nextZoom - zoom) < 0.001) return;
    onZoomChange(nextZoom);
    window.requestAnimationFrame(() => {
      viewport.scrollLeft = anchor * viewport.scrollWidth - pointer;
    });
  };

  const ticks = useMemo(() => Array.from({ length: 9 }, (_, index) => index / 8), []);

  return (
    <div className="timeline-viewport" ref={viewportRef} onWheel={handleWheel}>
      <div className="waveform-content" ref={contentRef} style={{ width: `${zoom * 100}%` }}>
        <div className="time-ruler" aria-hidden="true">
          {ticks.map((position) => (
            <span key={position} style={{ left: `${position * 100}%` }}>
              {formatTime(position * duration)}
            </span>
          ))}
        </div>
        <canvas
          ref={canvasRef}
          className="waveform-canvas"
          onPointerDown={(event) => onSeek(timeFromPointer(event.clientX))}
          aria-label="Audio waveform timeline. Click to seek."
        />
        <div
          className="edit-range-shade edit-range-before"
          style={{ width: `${(editor.editStart / duration) * 100}%` }}
          aria-hidden="true"
        />
        <div
          className="edit-range-shade edit-range-after"
          style={{ width: `${100 - (editor.editEnd / duration) * 100}%` }}
          aria-hidden="true"
        />
        <div
          className="selection-window"
          style={{
            left: `${(editor.selectionStart / duration) * 100}%`,
            width: `${((editor.selectionEnd - editor.selectionStart) / duration) * 100}%`,
          }}
          aria-hidden="true"
        />
        <button
          className="selection-handle selection-handle-start"
          style={{ left: `${(editor.selectionStart / duration) * 100}%` }}
          onPointerDown={(event) => handleSelectionPointerDown('start', event)}
          onPointerMove={handleSelectionPointerMove}
          onPointerUp={handleSelectionPointerUp}
          aria-label="Adjust selection start"
        />
        <button
          className="selection-handle selection-handle-end"
          style={{ left: `${(editor.selectionEnd / duration) * 100}%` }}
          onPointerDown={(event) => handleSelectionPointerDown('end', event)}
          onPointerMove={handleSelectionPointerMove}
          onPointerUp={handleSelectionPointerUp}
          aria-label="Adjust selection end"
        />
      </div>
    </div>
  );
}

function Studio() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const bassFilterRef = useRef<BiquadFilterNode | null>(null);
  const dryGainRef = useRef<GainNode | null>(null);
  const wetGainRef = useRef<GainNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const graphReadyRef = useRef(false);
  const animationFrameRef = useRef(0);
  const userIdRef = useRef('');

  const [trackName, setTrackName] = useState('');
  const [hasAudio, setHasAudio] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [looping, setLooping] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [volumeDb, setVolumeDb] = useState(0);
  const [bass, setBass] = useState(2);
  const [reverb, setReverb] = useState(45);
  const [pitch, setPitch] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [editor, setEditor] = useState<EditorState>(INITIAL_EDITOR);
  const [undoStack, setUndoStack] = useState<EditorState[]>([]);
  const [redoStack, setRedoStack] = useState<EditorState[]>([]);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareLink, setShareLink] = useState('');
  const [shareError, setShareError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyTracks, setHistoryTracks] = useState<StoredTrack[]>([]);
  const [historyLoadingId, setHistoryLoadingId] = useState('');
  const [historyDeletingId, setHistoryDeletingId] = useState('');
  const [currentTrackId, setCurrentTrackId] = useState('');

  const audioReady = hasAudio && duration > 0 && waveformPeaks.length > 0;
  const selectionLength = editor.selectionEnd - editor.selectionStart;
  const formattedVolume = formatDecibels(volumeDb);
  const volumeLevel = (volumeDb + 60) / 80;

  useEffect(() => {
    const userId = getLocalUserId();
    userIdRef.current = userId;
    void listStoredTracks(userId).then(setHistoryTracks).catch(() => undefined);
  }, []);

  const checkpoint = useCallback(() => {
    setUndoStack((stack) => [...stack, editor].slice(-24));
    setRedoStack([]);
  }, [editor]);

  const updateSelection = useCallback((start: number, end: number) => {
    setEditor((current) => ({
      ...current,
      selectionStart: clamp(start, current.editStart, current.editEnd - 0.1),
      selectionEnd: clamp(end, current.editStart + 0.1, current.editEnd),
    }));
  }, []);

  const setupAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || graphReadyRef.current) return audioContextRef.current;
    const context = new AudioContext();
    const source = context.createMediaElementSource(audio);
    const bassFilter = context.createBiquadFilter();
    const analyser = context.createAnalyser();
    const convolver = context.createConvolver();
    const dryGain = context.createGain();
    const wetGain = context.createGain();
    const masterGain = context.createGain();
    const reverbMix = getReverbMix(reverb);
    bassFilter.type = 'lowshelf';
    bassFilter.frequency.value = 180;
    bassFilter.gain.value = bass;
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.82;
    convolver.buffer = createImpulse(context, 1.8, 2.6);
    dryGain.gain.value = reverbMix.dry;
    wetGain.gain.value = reverbMix.wet;
    masterGain.gain.value = decibelsToGain(volumeDb);
    source.connect(bassFilter);
    bassFilter.connect(analyser);
    analyser.connect(dryGain);
    analyser.connect(convolver);
    convolver.connect(wetGain);
    dryGain.connect(masterGain);
    wetGain.connect(masterGain);
    masterGain.connect(context.destination);
    audioContextRef.current = context;
    analyserRef.current = analyser;
    bassFilterRef.current = bassFilter;
    dryGainRef.current = dryGain;
    wetGainRef.current = wetGain;
    masterGainRef.current = masterGain;
    graphReadyRef.current = true;
    return context;
  }, [bass, reverb, volumeDb]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const reverbMix = getReverbMix(reverb);
    audio.volume = 1;
    audio.playbackRate = 2 ** (pitch / 12);
    audio.preservesPitch = false;
    if (bassFilterRef.current) bassFilterRef.current.gain.value = bass;
    if (dryGainRef.current) dryGainRef.current.gain.value = reverbMix.dry;
    if (wetGainRef.current) wetGainRef.current.gain.value = reverbMix.wet;
    if (masterGainRef.current) masterGainRef.current.gain.value = decibelsToGain(volumeDb);
  }, [bass, pitch, reverb, volumeDb]);

  useEffect(() => {
    if (!playing) {
      window.cancelAnimationFrame(animationFrameRef.current);
      return;
    }
    const tick = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (!audioReady) {
        setCurrentTime(audio.currentTime);
        animationFrameRef.current = window.requestAnimationFrame(tick);
        return;
      }
      if (audio.currentTime >= editor.editEnd - 0.015) {
        if (looping) {
          audio.currentTime = editor.editStart;
        } else {
          audio.pause();
          setPlaying(false);
          audio.currentTime = editor.editEnd;
        }
      }
      setCurrentTime(audio.currentTime);
      animationFrameRef.current = window.requestAnimationFrame(tick);
    };
    animationFrameRef.current = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(animationFrameRef.current);
  }, [audioReady, editor.editEnd, editor.editStart, looping, playing]);

  useEffect(() => {
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioContextRef.current?.close();
    };
  }, []);

  const handleAudioFile = useCallback(async (file: File, options: LoadAudioOptions = {}) => {
    if (!file.type.startsWith('audio/') && !/\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(file.name)) {
      return;
    }
    const stored = options.storedTrack;
    const nextName = stored?.name ?? file.name.replace(/\.[^.]+$/, '').toUpperCase();
    const nextVolume = stored?.settings.volumeDb ?? volumeDb;
    const nextBass = stored?.settings.bass ?? bass;
    const nextReverb = stored?.settings.reverb ?? reverb;
    const nextPitch = stored?.settings.pitch ?? pitch;
    const nextLooping = stored?.settings.looping ?? looping;
    const nextZoom = stored?.settings.zoom ?? 1;
    setLoadingAudio(true);
    setShareLink('');
    setShareError('');
    setPlaying(false);
    setDuration(0);
    setWaveformPeaks([]);
    setEditor(INITIAL_EDITOR);
    setCurrentTime(0);
    setZoom(nextZoom);
    setVolumeDb(nextVolume);
    setBass(nextBass);
    setReverb(nextReverb);
    setPitch(nextPitch);
    setLooping(nextLooping);
    audioBufferRef.current = null;
    audioRef.current?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const nextUrl = URL.createObjectURL(file);
    audioUrlRef.current = nextUrl;
    const audio = audioRef.current;
    if (audio) {
      audio.src = nextUrl;
      audio.load();
    }
    setTrackName(nextName);
    setHasAudio(true);
    const context = setupAudioGraph();
    if (context?.state === 'suspended') await context.resume().catch(() => undefined);
    if (audio) {
      audio.playbackRate = 2 ** (nextPitch / 12);
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
    let decodeContext: AudioContext | null = null;
    try {
      decodeContext = new AudioContext();
      const decoded = await decodeContext.decodeAudioData(await file.arrayBuffer());
      audioBufferRef.current = decoded;
      const nextDuration = decoded.duration;
      const storedEditor = stored?.settings.editor;
      const editStart = clamp(storedEditor?.editStart ?? 0, 0, Math.max(0, nextDuration - 0.1));
      const editEnd = clamp(storedEditor?.editEnd ?? nextDuration, editStart + 0.1, nextDuration);
      const selectionStart = clamp(
        storedEditor?.selectionStart ?? nextDuration * 0.16,
        editStart,
        Math.max(editStart, editEnd - 0.1),
      );
      const selectionEnd = clamp(
        storedEditor?.selectionEnd ?? nextDuration * 0.72,
        selectionStart + 0.1,
        editEnd,
      );
      const nextEditor = {
        selectionStart,
        selectionEnd,
        editStart,
        editEnd,
        splitMarkers: (storedEditor?.splitMarkers ?? []).filter(
          (marker) => marker > editStart && marker < editEnd,
        ),
      };
      setDuration(nextDuration);
      setWaveformPeaks(getWaveformPeaks(decoded));
      setEditor(nextEditor);
      setCurrentTime(editStart);
      setUndoStack([]);
      setRedoStack([]);
      if (stored) {
        setCurrentTrackId(stored.id);
      } else {
        const userId = userIdRef.current || getLocalUserId();
        userIdRef.current = userId;
        const now = Date.now();
        const track: StoredTrack = {
          id: crypto.randomUUID(),
          ownerId: userId,
          fileName: file.name,
          name: nextName,
          type: file.type || 'application/octet-stream',
          size: file.size,
          duration: nextDuration,
          createdAt: now,
          updatedAt: now,
          settings: {
            volumeDb: nextVolume,
            bass: nextBass,
            reverb: nextReverb,
            pitch: nextPitch,
            looping: nextLooping,
            zoom: nextZoom,
            editor: nextEditor,
          },
        };
        setCurrentTrackId(track.id);
        void saveStoredTrack(track, file).then(setHistoryTracks).catch(() => undefined);
      }
    } catch {
      setHasAudio(false);
    } finally {
      await decodeContext?.close();
      setLoadingAudio(false);
    }
  }, [bass, looping, pitch, reverb, setupAudioGraph, volumeDb]);

  const openHistoryTrack = useCallback(async (track: StoredTrack) => {
    setHistoryLoadingId(track.id);
    try {
      const blob = await getStoredAudio(track.id);
      if (!blob) return;
      const file = new File([blob], track.fileName, { type: track.type });
      await handleAudioFile(file, { storedTrack: track });
      setHistoryOpen(false);
    } finally {
      setHistoryLoadingId('');
    }
  }, [handleAudioFile]);

  const deleteHistoryTrack = useCallback(async (id: string) => {
    setHistoryDeletingId(id);
    try {
      await deleteStoredTrack(id);
      setHistoryTracks((tracks) => tracks.filter((track) => track.id !== id));
      if (id === currentTrackId) setCurrentTrackId('');
    } finally {
      setHistoryDeletingId('');
    }
  }, [currentTrackId]);

  useEffect(() => {
    if (!currentTrackId || !audioReady) return;
    const settings: StoredTrackSettings = {
      volumeDb,
      bass,
      reverb,
      pitch,
      looping,
      zoom,
      editor,
    };
    const timeout = window.setTimeout(() => {
      void updateStoredTrackSettings(currentTrackId, settings).catch(() => undefined);
      setHistoryTracks((tracks) => tracks.map((track) => (
        track.id === currentTrackId ? { ...track, settings, updatedAt: Date.now() } : track
      )));
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [audioReady, bass, currentTrackId, editor, looping, pitch, reverb, volumeDb, zoom]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioReady) {
      if (!loadingAudio) fileInputRef.current?.click();
      return;
    }
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    const context = setupAudioGraph();
    if (context?.state === 'suspended') await context.resume();
    if (audio.currentTime < editor.editStart || audio.currentTime >= editor.editEnd) {
      audio.currentTime = editor.editStart;
    }
    await audio.play();
    setPlaying(true);
  }, [audioReady, editor.editEnd, editor.editStart, loadingAudio, playing, setupAudioGraph]);

  const seekTo = useCallback(
    (time: number) => {
      const nextTime = clamp(time, editor.editStart, editor.editEnd);
      if (audioRef.current && hasAudio) audioRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [editor.editEnd, editor.editStart, hasAudio],
  );

  const stopPlayback = useCallback(() => {
    const audio = audioRef.current;
    audio?.pause();
    if (audio) audio.currentTime = editor.editStart;
    setCurrentTime(editor.editStart);
    setPlaying(false);
  }, [editor.editStart]);

  const splitAtPlayhead = useCallback(() => {
    if (!hasAudio) {
      return;
    }
    const point = clamp(currentTime, editor.editStart, editor.editEnd);
    if (point <= editor.editStart + 0.02 || point >= editor.editEnd - 0.02) {
      return;
    }
    checkpoint();
    setEditor((current) => ({
      ...current,
      splitMarkers: [...current.splitMarkers.filter((marker) => Math.abs(marker - point) > 0.04), point].sort(
        (a, b) => a - b,
      ),
    }));
  }, [checkpoint, currentTime, editor.editEnd, editor.editStart, hasAudio]);

  const cropSelection = useCallback(() => {
    if (!hasAudio) {
      return;
    }
    checkpoint();
    setEditor((current) => ({
      ...current,
      editStart: current.selectionStart,
      editEnd: current.selectionEnd,
      splitMarkers: current.splitMarkers.filter(
        (marker) => marker > current.selectionStart && marker < current.selectionEnd,
      ),
    }));
    seekTo(editor.selectionStart);
  }, [checkpoint, editor.selectionStart, hasAudio, seekTo]);

  const undo = useCallback(() => {
    setUndoStack((stack) => {
      const previous = stack.at(-1);
      if (!previous) return stack;
      setRedoStack((redo) => [editor, ...redo].slice(0, 24));
      setEditor(previous);
      return stack.slice(0, -1);
    });
  }, [editor]);

  const redo = useCallback(() => {
    setRedoStack((stack) => {
      const next = stack[0];
      if (!next) return stack;
      setUndoStack((undoItems) => [...undoItems, editor].slice(-24));
      setEditor(next);
      return stack.slice(1);
    });
  }, [editor]);

  const renderProcessedAudio = useCallback(async () => {
    const sourceBuffer = audioBufferRef.current;
    if (!sourceBuffer) throw new Error('Open audio first');
    const rate = 2 ** (pitch / 12);
    const sourceDuration = editor.editEnd - editor.editStart;
    const outputFrames = Math.max(1, Math.ceil((sourceDuration / rate) * sourceBuffer.sampleRate));
    const context = new OfflineAudioContext(
      sourceBuffer.numberOfChannels,
      outputFrames,
      sourceBuffer.sampleRate,
    );
    const source = context.createBufferSource();
    const bassFilter = context.createBiquadFilter();
    const convolver = context.createConvolver();
    const dryGain = context.createGain();
    const wetGain = context.createGain();
    const master = context.createGain();
    const reverbMix = getReverbMix(reverb);
    source.buffer = sourceBuffer;
    source.playbackRate.value = rate;
    bassFilter.type = 'lowshelf';
    bassFilter.frequency.value = 180;
    bassFilter.gain.value = bass;
    convolver.buffer = createImpulse(context, 1.8, 2.6);
    dryGain.gain.value = reverbMix.dry;
    wetGain.gain.value = reverbMix.wet;
    master.gain.value = decibelsToGain(volumeDb);
    source.connect(bassFilter);
    bassFilter.connect(dryGain);
    bassFilter.connect(convolver);
    convolver.connect(wetGain);
    dryGain.connect(master);
    wetGain.connect(master);
    master.connect(context.destination);
    source.start(0, editor.editStart, sourceDuration);
    const rendered = await context.startRendering();
    return {
      blob: new Blob([encodeWaveFile(rendered)], { type: 'audio/wav' }),
      duration: rendered.duration,
    };
  }, [bass, editor.editEnd, editor.editStart, pitch, reverb, volumeDb]);

  const exportAudio = useCallback(async () => {
    if (!audioBufferRef.current) {
      fileInputRef.current?.click();
      return;
    }
    setExporting(true);
    try {
      const { blob } = await renderProcessedAudio();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${trackName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'slax-master'}.wav`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setShareError('Export failed');
    } finally {
      setExporting(false);
    }
  }, [renderProcessedAudio, trackName]);

  const shareSession = useCallback(async () => {
    if (!audioBufferRef.current) {
      fileInputRef.current?.click();
      return;
    }
    setSharing(true);
    setShareLink('');
    setShareError('');
    try {
      const rendered = await renderProcessedAudio();
      if (rendered.blob.size > 95 * 1024 * 1024) {
        throw new Error('This edit is over the 95 MiB share limit');
      }
      const id = crypto.randomUUID();
      const response = await fetch(`/api/shares/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'audio/wav',
          'X-Slax-Name': encodeURIComponent(trackName),
          'X-Slax-Duration': String(rendered.duration),
          'X-Slax-Owner': userIdRef.current || getLocalUserId(),
        },
        body: rendered.blob,
      });
      const body = await response.json() as { url?: string; error?: string };
      if (!response.ok || !body.url) throw new Error(body.error || 'Upload failed');
      setShareLink(body.url);
      await navigator.clipboard.writeText(body.url).catch(() => undefined);
    } catch (reason) {
      setShareError(reason instanceof Error ? reason.message : 'Upload failed');
    } finally {
      setSharing(false);
    }
  }, [renderProcessedAudio, trackName]);

  const copyShareLink = useCallback(() => {
    if (!shareLink) return;
    void navigator.clipboard.writeText(shareLink);
  }, [shareLink]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) void togglePlay();
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.matches('input, textarea, select, button')) return;
      if (event.key.toLowerCase() === 's') splitAtPlayhead();
      if (event.key.toLowerCase() === 'c') cropSelection();
      if (event.key.toLowerCase() === 'l') setLooping((value) => !value);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cropSelection, redo, splitAtPlayhead, togglePlay, undo]);

  const presets = [
    { label: 'Master', value: formattedVolume, icon: Volume2 },
    { label: 'Bass', value: `${bass > 0 ? '+' : ''}${bass} dB`, icon: Waves },
    { label: 'Space', value: `${reverb}%`, icon: Activity },
    { label: 'Pitch', value: `${pitch > 0 ? '+' : ''}${pitch} st`, icon: Music },
  ];

  return (
    <main className="app-shell">
      <audio
        ref={audioRef}
        loop={looping}
        onEnded={() => {
          setPlaying(false);
        }}
      />
      <input
        ref={fileInputRef}
        className="visually-hidden"
        type="file"
        accept="audio/*,.flac"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleAudioFile(file);
          event.currentTarget.value = '';
        }}
      />

      <header className="topbar">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            {[11, 22, 34, 18, 28].map((height, index) => (
              <span key={index} style={{ height }} />
            ))}
          </span>
          <span className="brand-copy">
            <strong>SLAX</strong>
            <span>STUDIO</span>
          </span>
        </div>

        <div className="project-identity">
          {hasAudio && <span className="project-name">{trackName}</span>}
        </div>

        <div className="top-actions">
          <button
            className="button button-ghost"
            onClick={() => void shareSession()}
            disabled={!audioReady || sharing}
          >
            {sharing ? <LoaderCircle className="spin" size={15} /> : <Share2 size={15} />}
            {sharing ? 'Uploading…' : 'Share'}
          </button>
          <button className="button button-metal" onClick={() => void exportAudio()} disabled={exporting || !audioReady}>
            {exporting ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}
            Export WAV
          </button>
        </div>
      </header>

      {(shareLink || shareError) && (
        <div className={`share-notice ${shareError ? 'share-notice-error' : ''}`}>
          <span>{shareError || 'Link copied · expires in 7 days'}</span>
          {shareLink && (
            <button onClick={copyShareLink} aria-label="Copy share link"><Link2 size={14} /> Copy</button>
          )}
        </div>
      )}

      <section className="workspace">
        <aside className="control-rack panel-surface">
          <div className="panel-heading">
            <div>
              <h2>Controls</h2>
            </div>
            <SlidersHorizontal size={16} />
          </div>

          <button
            className="source-button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const file = event.dataTransfer.files[0];
              if (file) void handleAudioFile(file);
            }}
          >
            <span className="dropzone-icon">
              {hasAudio ? <FileAudio size={19} /> : <Upload size={19} />}
            </span>
            <span>
              <strong>{hasAudio ? 'Replace audio' : 'Open audio'}</strong>
            </span>
          </button>

          {audioReady ? (
            <>
              <div className="master-card">
            <div className="master-copy">
              <span className="eyebrow">MASTER VOLUME</span>
              <strong>{formattedVolume}</strong>
              <small>{volumeDb === 0 ? 'UNITY' : volumeDb > 0 ? 'BOOST' : 'CUT'}</small>
            </div>
            <div className="vertical-fader-wrap">
              <div className="meter-scale" aria-hidden="true">
                <span>+20</span>
                <span>0</span>
                <span>-24</span>
                <span>-60</span>
              </div>
              <input
                className="vertical-fader"
                type="range"
                min="-60"
                max="20"
                step="1"
                value={volumeDb}
                onChange={(event) => setVolumeDb(Number(event.target.value))}
                aria-label="Master volume"
              />
              <div className="level-meter" aria-hidden="true">
                {Array.from({ length: 15 }, (_, index) => (
                  <span key={index} className={index / 15 < volumeLevel * (playing ? 0.92 : 0.58) ? 'active' : ''} />
                ))}
              </div>
            </div>
              </div>

              <div className="control-stack">
            <label className="rack-control">
              <span>
                <Waves size={15} />
                Low shelf
              </span>
              <strong>{bass > 0 ? '+' : ''}{bass} dB</strong>
              <input
                type="range"
                min="-12"
                max="12"
                step="1"
                value={bass}
                onChange={(event) => setBass(Number(event.target.value))}
              />
            </label>
            <label className="rack-control">
              <span>
                <Activity size={15} />
                Reverb
              </span>
              <strong>{reverb}%</strong>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={reverb}
                onChange={(event) => setReverb(Number(event.target.value))}
              />
            </label>
            <label className="rack-control pitch-control">
              <span>
                <Music size={15} />
                Key / pitch
              </span>
              <strong>{pitch > 0 ? '+' : ''}{pitch} st</strong>
              <input
                type="range"
                min="-10"
                max="10"
                step="1"
                value={pitch}
                onChange={(event) => setPitch(Number(event.target.value))}
              />
              <span className="range-labels"><i>-10</i><i>0</i><i>+10</i></span>
            </label>
              </div>
            </>
          ) : null}

          <div className="history-section">
            <button
              className={`history-trigger ${historyOpen ? 'is-open' : ''}`}
              onClick={() => setHistoryOpen((open) => !open)}
              aria-expanded={historyOpen}
            >
              <span><HistoryIcon size={15} /> History</span>
              <strong>{historyTracks.length} / {HISTORY_LIMIT}</strong>
            </button>
            {historyOpen && (
              <div className="history-list">
                {historyTracks.length ? historyTracks.map((track) => (
                  <div
                    className={`history-item ${track.id === currentTrackId ? 'is-current' : ''}`}
                    key={track.id}
                  >
                    <button
                      className="history-open"
                      onClick={() => void openHistoryTrack(track)}
                      disabled={Boolean(historyLoadingId || historyDeletingId)}
                    >
                      <span>
                        {historyLoadingId === track.id ? <LoaderCircle className="spin" size={13} /> : <FileAudio size={13} />}
                      </span>
                      <strong>{track.name}</strong>
                      <small className="history-duration">{formatTime(track.duration)}</small>
                    </button>
                    <button
                      className="history-delete"
                      onClick={() => void deleteHistoryTrack(track.id)}
                      disabled={Boolean(historyLoadingId || historyDeletingId)}
                      aria-label={`Delete ${track.name} from history`}
                    >
                      {historyDeletingId === track.id ? <LoaderCircle className="spin" size={13} /> : <Trash2 size={13} />}
                    </button>
                  </div>
                )) : <p>No saved audio</p>}
              </div>
            )}
          </div>
        </aside>

        <section className={`studio-stage ${audioReady ? '' : 'studio-stage-empty'}`}>
          <div className="stage-heading">
            <div>
              <div className="stage-title-row">
                {audioReady && <span className="track-number">01</span>}
                <h1>{audioReady ? trackName : 'New session'}</h1>
              </div>
            </div>
            {audioReady && (
              <div className="timeline-gesture">
                <span>{Math.round(zoom * 100)}%</span>
                SCROLL ZOOM · SHIFT SCROLL PAN
              </div>
            )}
          </div>

          {audioReady ? (
            <>
              <div className="waveform-panel panel-surface">
                <WaveformTimeline
                  peaks={waveformPeaks}
                  duration={duration}
                  currentTime={currentTime}
                  editor={editor}
                  zoom={zoom}
                  onSeek={seekTo}
                  onZoomChange={setZoom}
                  onSelectionChange={updateSelection}
                  onSelectionStart={checkpoint}
                />
                <div className="waveform-toolbar">
                  <div className="time-readout">
                    <span>{formatTime(currentTime, true)}</span>
                    <i>/</i>
                    <strong>{formatTime(duration, true)}</strong>
                  </div>
                  <div className="edit-actions">
                    <button className="button button-compact" onClick={splitAtPlayhead}>
                      <Scissors size={14} />
                      Split
                    </button>
                    <button className="button button-compact" onClick={cropSelection}>
                      <Crop size={14} />
                      Crop selection
                    </button>
                    <span className="selection-readout">SEL {formatTime(selectionLength, true)}</span>
                  </div>
                </div>
              </div>

            <div className="spectrum-panel panel-surface">
              <div className="mini-heading">
                <span><AudioWaveform size={15} /> FREQUENCY</span>
              </div>
              <Spectrum analyserRef={analyserRef} active={playing} reverb={reverb} />
              <div className="frequency-scale" aria-hidden="true">
                <span>30</span><span>100</span><span>500</span><span>1K</span><span>5K</span><span>12K</span><span>20K</span>
              </div>
            </div>
            </>
          ) : (
            <div
              className="empty-studio panel-surface"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const file = event.dataTransfer.files[0];
                if (file) void handleAudioFile(file);
              }}
            >
              <div className="empty-studio-copy">
                <h2>Make the track yours.</h2>
                <p>Create slowed + reverb edits, boost bass, raise volume, and export a clean WAV.</p>
                <button
                  className="button button-metal empty-open-button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={loadingAudio}
                >
                  {loadingAudio ? <LoaderCircle className="spin" size={15} /> : <FileAudio size={15} />}
                  {loadingAudio ? 'Opening…' : 'Open audio'}
                </button>
              </div>
            </div>
          )}
        </section>

        <aside className="right-rack">
          <section className="ai-panel panel-surface">
            <div className="panel-heading">
              <div>
                <h2>Stem separation</h2>
                <span className="coming-soon">COMING SOON</span>
              </div>
              <WandSparkles size={17} />
            </div>
            <button className="ai-tool" disabled>
              <span className="ai-icon"><MicOff size={20} /></span>
              <span>
                <strong>Remove vocals</strong>
              </span>
            </button>
            <button className="ai-tool" disabled>
              <span className="ai-icon"><Music size={20} /></span>
              <span>
                <strong>Remove instrumental</strong>
              </span>
            </button>
          </section>

          {audioReady && (
            <section className="session-panel panel-surface">
              <div className="panel-heading compact-heading">
                <div>
                  <h2>Processing</h2>
                </div>
                <ChevronDown size={15} />
              </div>
              <div className="preset-list">
                {presets.map(({ label, value, icon: Icon }) => (
                  <div className="preset-row" key={label}>
                    <span><Icon size={14} /></span>
                    <div><strong>{label}</strong></div>
                    <i>{value}</i>
                  </div>
                ))}
              </div>
            </section>
          )}
        </aside>
      </section>

      <footer className="transport-bar">
        <a className="github-bubble" href="https://github.com/cesare-nq" target="_blank" rel="noreferrer">
          <Github size={15} />
          <span>cesare.nq</span>
        </a>
        <div className="transport-controls">
          <button className="icon-button" onClick={() => seekTo(editor.editStart)} disabled={!audioReady} aria-label="Go to edit start">
            <SkipBack size={17} />
          </button>
          <button className="icon-button" onClick={stopPlayback} disabled={!audioReady} aria-label="Stop">
            <Square size={14} fill="currentColor" />
          </button>
          <button className="play-button" onClick={() => void togglePlay()} disabled={!audioReady} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
          </button>
          <button className="icon-button" onClick={() => seekTo(editor.editEnd)} disabled={!audioReady} aria-label="Go to edit end">
            <SkipForward size={17} />
          </button>
          <button
            className={`icon-button ${looping ? 'is-active' : ''}`}
            onClick={() => setLooping((value) => !value)}
            disabled={!audioReady}
            aria-pressed={looping}
            aria-label="Loop edit"
          >
            <Repeat2 size={16} />
          </button>
        </div>
        <div className="undo-controls">
          <button className="button button-ghost button-compact" onClick={undo} disabled={!undoStack.length}>
            <Undo2 size={14} /> Undo
          </button>
          <button className="button button-ghost button-compact" onClick={redo} disabled={!redoStack.length}>
            <Redo2 size={14} /> Redo
          </button>
        </div>
      </footer>
    </main>
  );
}

export default function Home() {
  const shareId = useSyncExternalStore(
    () => () => undefined,
    () => new URLSearchParams(window.location.search).get('share'),
    () => null,
  );
  return shareId ? <SharedTrack id={shareId} /> : <Studio />;
}
