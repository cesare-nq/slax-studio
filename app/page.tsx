'use client';

import {
  Activity,
  AudioWaveform,
  ChevronDown,
  Crop,
  Download,
  FileAudio,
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
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';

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

function formatDecibels(volume: number) {
  if (volume <= 0.001) return '-∞ dB';
  return `${(20 * Math.log10(volume)).toFixed(1)} dB`;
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

function Spectrum({ analyserRef, active }: { analyserRef: RefObject<AnalyserNode | null>; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    let animationFrame = 0;
    let frequencyData: Uint8Array<ArrayBuffer> | null = null;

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
        const idleValue =
          (0.2 + Math.abs(Math.sin(index * 0.41 + 0.8)) * 0.24) *
          (0.45 + Math.sin(normalizedIndex * Math.PI) * 0.5);
        const energy = active && analyser ? Math.max(0.035, liveValue) : idleValue;
        const barHeight = Math.max(3, energy * (height - 18));
        const x = index * (barWidth + gap);
        context.globalAlpha = active ? 0.95 : 0.42;
        context.fillRect(x, height - barHeight, barWidth, barHeight);
      }
      context.globalAlpha = 1;
      animationFrame = window.requestAnimationFrame(draw);
    };

    draw();
    return () => window.cancelAnimationFrame(animationFrame);
  }, [active, analyserRef]);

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

export default function Home() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const bassFilterRef = useRef<BiquadFilterNode | null>(null);
  const dryGainRef = useRef<GainNode | null>(null);
  const wetGainRef = useRef<GainNode | null>(null);
  const graphReadyRef = useRef(false);
  const animationFrameRef = useRef(0);

  const [trackName, setTrackName] = useState('Untitled');
  const [hasAudio, setHasAudio] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [looping, setLooping] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [volume, setVolume] = useState(0.82);
  const [bass, setBass] = useState(2);
  const [reverb, setReverb] = useState(18);
  const [pitch, setPitch] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [editor, setEditor] = useState<EditorState>(INITIAL_EDITOR);
  const [undoStack, setUndoStack] = useState<EditorState[]>([]);
  const [redoStack, setRedoStack] = useState<EditorState[]>([]);
  const [status, setStatus] = useState('READY');
  const [exporting, setExporting] = useState(false);

  const audioReady = hasAudio && duration > 0 && waveformPeaks.length > 0;
  const selectionLength = editor.selectionEnd - editor.selectionStart;
  const volumeDb = formatDecibels(volume);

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
    bassFilter.type = 'lowshelf';
    bassFilter.frequency.value = 180;
    bassFilter.gain.value = bass;
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.82;
    convolver.buffer = createImpulse(context, 1.8, 2.6);
    dryGain.gain.value = 1 - (reverb / 100) * 0.32;
    wetGain.gain.value = (reverb / 100) * 0.62;
    source.connect(bassFilter);
    bassFilter.connect(analyser);
    analyser.connect(dryGain);
    analyser.connect(convolver);
    convolver.connect(wetGain);
    dryGain.connect(context.destination);
    wetGain.connect(context.destination);
    audioContextRef.current = context;
    analyserRef.current = analyser;
    bassFilterRef.current = bassFilter;
    dryGainRef.current = dryGain;
    wetGainRef.current = wetGain;
    graphReadyRef.current = true;
    return context;
  }, [bass, reverb]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.playbackRate = 2 ** (pitch / 12);
    audio.preservesPitch = false;
    if (bassFilterRef.current) bassFilterRef.current.gain.value = bass;
    if (dryGainRef.current) dryGainRef.current.gain.value = 1 - (reverb / 100) * 0.32;
    if (wetGainRef.current) wetGainRef.current.gain.value = (reverb / 100) * 0.62;
  }, [bass, pitch, reverb, volume]);

  useEffect(() => {
    if (!playing) {
      window.cancelAnimationFrame(animationFrameRef.current);
      return;
    }
    const tick = () => {
      const audio = audioRef.current;
      if (!audio) return;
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
  }, [editor.editEnd, editor.editStart, looping, playing]);

  useEffect(() => {
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioContextRef.current?.close();
    };
  }, []);

  const handleAudioFile = useCallback(async (file: File) => {
    if (!file.type.startsWith('audio/') && !/\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(file.name)) {
      setStatus('UNSUPPORTED');
      return;
    }
    setLoadingAudio(true);
    setStatus('OPENING');
    setPlaying(false);
    setDuration(0);
    setWaveformPeaks([]);
    setEditor(INITIAL_EDITOR);
    setCurrentTime(0);
    setZoom(1);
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
    setTrackName(file.name.replace(/\.[^.]+$/, '').toUpperCase());
    setHasAudio(true);
    let decodeContext: AudioContext | null = null;
    try {
      decodeContext = new AudioContext();
      const decoded = await decodeContext.decodeAudioData(await file.arrayBuffer());
      audioBufferRef.current = decoded;
      const nextDuration = decoded.duration;
      const selectionStart = nextDuration * 0.16;
      const selectionEnd = nextDuration * 0.72;
      setDuration(nextDuration);
      setWaveformPeaks(getWaveformPeaks(decoded));
      setEditor({
        selectionStart,
        selectionEnd,
        editStart: 0,
        editEnd: nextDuration,
        splitMarkers: [],
      });
      setCurrentTime(0);
      setUndoStack([]);
      setRedoStack([]);
      setStatus('READY');
    } catch {
      setStatus('WAVEFORM UNAVAILABLE');
    } finally {
      await decodeContext?.close();
      setLoadingAudio(false);
    }
  }, []);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioReady) {
      if (!loadingAudio) fileInputRef.current?.click();
      setStatus(loadingAudio ? 'OPENING' : 'OPEN AUDIO');
      return;
    }
    if (playing) {
      audio.pause();
      setPlaying(false);
      setStatus('PAUSED');
      return;
    }
    const context = setupAudioGraph();
    if (context?.state === 'suspended') await context.resume();
    if (audio.currentTime < editor.editStart || audio.currentTime >= editor.editEnd) {
      audio.currentTime = editor.editStart;
    }
    await audio.play();
    setPlaying(true);
    setStatus('PLAYING');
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
    setStatus('STOPPED');
  }, [editor.editStart]);

  const splitAtPlayhead = useCallback(() => {
    if (!hasAudio) {
      setStatus('OPEN AUDIO');
      return;
    }
    const point = clamp(currentTime, editor.editStart, editor.editEnd);
    if (point <= editor.editStart + 0.02 || point >= editor.editEnd - 0.02) {
      setStatus('MOVE PLAYHEAD');
      return;
    }
    checkpoint();
    setEditor((current) => ({
      ...current,
      splitMarkers: [...current.splitMarkers.filter((marker) => Math.abs(marker - point) > 0.04), point].sort(
        (a, b) => a - b,
      ),
    }));
    setStatus(`SPLIT · ${formatTime(point, true)}`);
  }, [checkpoint, currentTime, editor.editEnd, editor.editStart, hasAudio]);

  const cropSelection = useCallback(() => {
    if (!hasAudio) {
      setStatus('OPEN AUDIO');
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
    setStatus(`CROPPED · ${formatTime(selectionLength, true)}`);
  }, [checkpoint, editor.selectionStart, hasAudio, seekTo, selectionLength]);

  const undo = useCallback(() => {
    setUndoStack((stack) => {
      const previous = stack.at(-1);
      if (!previous) return stack;
      setRedoStack((redo) => [editor, ...redo].slice(0, 24));
      setEditor(previous);
      setStatus('UNDO');
      return stack.slice(0, -1);
    });
  }, [editor]);

  const redo = useCallback(() => {
    setRedoStack((stack) => {
      const next = stack[0];
      if (!next) return stack;
      setUndoStack((undoItems) => [...undoItems, editor].slice(-24));
      setEditor(next);
      setStatus('REDO');
      return stack.slice(1);
    });
  }, [editor]);

  const exportAudio = useCallback(async () => {
    const sourceBuffer = audioBufferRef.current;
    if (!sourceBuffer) {
      fileInputRef.current?.click();
      setStatus('OPEN AUDIO');
      return;
    }
    setExporting(true);
    setStatus('EXPORTING');
    try {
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
      source.buffer = sourceBuffer;
      source.playbackRate.value = rate;
      bassFilter.type = 'lowshelf';
      bassFilter.frequency.value = 180;
      bassFilter.gain.value = bass;
      convolver.buffer = createImpulse(context, 1.8, 2.6);
      dryGain.gain.value = 1 - (reverb / 100) * 0.32;
      wetGain.gain.value = (reverb / 100) * 0.62;
      master.gain.value = volume;
      source.connect(bassFilter);
      bassFilter.connect(dryGain);
      bassFilter.connect(convolver);
      convolver.connect(wetGain);
      dryGain.connect(master);
      wetGain.connect(master);
      master.connect(context.destination);
      source.start(0, editor.editStart, sourceDuration);
      const rendered = await context.startRendering();
      const output = encodeWaveFile(rendered);
      const url = URL.createObjectURL(new Blob([output], { type: 'audio/wav' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${trackName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'slax-master'}.wav`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus('EXPORTED');
    } catch {
      setStatus('EXPORT FAILED');
    } finally {
      setExporting(false);
    }
  }, [bass, editor.editEnd, editor.editStart, pitch, reverb, trackName, volume]);

  const shareSession = useCallback(async () => {
    const shareData = {
      title: 'SLAX STUDIO',
      text: `${trackName} · edited locally in SLAX STUDIO`,
      url: window.location.href,
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else {
        await navigator.clipboard.writeText(window.location.href);
      }
      setStatus('LINK READY');
    } catch {
      setStatus('CANCELLED');
    }
  }, [trackName]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches('input, textarea, select, button')) return;
      if (event.code === 'Space') {
        event.preventDefault();
        void togglePlay();
      }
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
    { label: 'Master', value: volumeDb, icon: Volume2 },
    { label: 'Bass', value: `${bass > 0 ? '+' : ''}${bass} dB`, icon: Waves },
    { label: 'Space', value: `${reverb}%`, icon: Activity },
    { label: 'Pitch', value: `${pitch > 0 ? '+' : ''}${pitch} st`, icon: Music },
  ];

  return (
    <main className="app-shell">
      <audio ref={audioRef} onEnded={() => setPlaying(false)} />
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
          <span className="project-name">{trackName}</span>
        </div>

        <div className="top-actions">
          <button className="button button-ghost" onClick={() => void shareSession()}>
            <Share2 size={15} />
            Share
          </button>
          <button className="button button-metal" onClick={() => void exportAudio()} disabled={exporting || !audioReady}>
            {exporting ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}
            Export WAV
          </button>
        </div>
      </header>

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
              <strong>{volumeDb}</strong>
              <small>{Math.round(volume * 100)}%</small>
            </div>
            <div className="vertical-fader-wrap">
              <div className="meter-scale" aria-hidden="true">
                <span>0</span>
                <span>-12</span>
                <span>-24</span>
                <span>-48</span>
              </div>
              <input
                className="vertical-fader"
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={volume}
                onChange={(event) => setVolume(Number(event.target.value))}
                aria-label="Master volume"
              />
              <div className="level-meter" aria-hidden="true">
                {Array.from({ length: 15 }, (_, index) => (
                  <span key={index} className={index / 15 < volume * (playing ? 0.92 : 0.58) ? 'active' : ''} />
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
                <span><AudioWaveform size={15} /> FREQUENCY ANALYZER</span>
                <small>{playing ? 'LIVE' : 'IDLE'}</small>
              </div>
              <Spectrum analyserRef={analyserRef} active={playing} />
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
              <button
                className="button button-metal empty-open-button"
                onClick={() => fileInputRef.current?.click()}
                disabled={loadingAudio}
              >
                {loadingAudio ? <LoaderCircle className="spin" size={15} /> : <FileAudio size={15} />}
                {loadingAudio ? 'Opening…' : 'Open audio'}
              </button>
            </div>
          )}
        </section>

        <aside className="right-rack">
          <section className="ai-panel panel-surface">
            <div className="panel-heading">
              <div>
                <h2>Stem separation</h2>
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
        <div className="transport-status">
          <span className="status-orb" />
          <div><strong>{status}</strong></div>
        </div>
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
        <div className="history-controls">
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
