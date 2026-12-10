(() => {
  'use strict';

  const HALO_RADIUS = 96;
  const HALO_CIRCUMFERENCE = 2 * Math.PI * HALO_RADIUS;
  const URGE_HALO_CIRCUMFERENCE = 2 * Math.PI * 54;
  const MICRO_GATE_SECONDS = 120;
  const URGE_COOLDOWN_SECONDS = 15;

  const VALID_THEMES = new Set(['obsidian', 'amber', 'daylight']);

  function formatDueDateLabel(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '';
    const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return isoDate;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = Number(m[3]);
    const monthName = months[Number(m[2]) - 1] || m[2];
    return `${day} ${monthName}`;
  }

  function applyTheme(themeName, persist = true) {
    const chosen = VALID_THEMES.has(themeName) ? themeName : 'obsidian';
    state.theme = chosen;
    if (chosen === 'obsidian') {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = chosen;
    }
    const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (colorSchemeMeta) colorSchemeMeta.setAttribute('content', chosen === 'daylight' ? 'light' : 'dark');
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', chosen === 'daylight' ? '#f1f4f8' : chosen === 'amber' ? '#0c0906' : '#06070a');
    }
    if ($('topbar-theme-select')) $('topbar-theme-select').value = chosen;
    if (persist) {
      try {
        window.localStorage?.setItem('doshe_v1_theme', chosen);
      } catch (_) {
        // ignore
      }
      if (typeof localApiStore !== 'undefined') {
        const cur = localApiStore.readJson('prefs', {});
        localApiStore.writeJson('prefs', { ...cur, theme: chosen });
      }
    }
  }

  function getLocalDateKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getYesterdayDateKey(todayKey) {
    const [y, m, d] = todayKey.split('-').map(Number);
    return getLocalDateKey(new Date(y, m - 1, d - 1));
  }

  // --- Application State ---
  const state = {
    activeView: 'focus',
    focusStage: 'gate', // 'gate' | 'micro' | 'sprint' | 'reflection'
    selectedMinutes: 25,
    currentSession: null,
    timerInterval: null,
    timerPaused: false,
    microRemainingSec: MICRO_GATE_SECONDS,
    microTotalSec: MICRO_GATE_SECONDS,
    sprintTotalSec: 25 * 60,
    sprintRemainingSec: 25 * 60,
    sprintElapsedSec: 0,
    sprintTabSwitches: 0,
    lastTabSwitchAt: 0,
    strictMode: false,
    sprintBreaches: 0,
    exitingFullscreenCleanly: false,
    canvasTheme: 'off', // 'off' | 'aurora' | 'rain' | 'orbit' | 'ribbon'
    audioMode: 'off', // 'off' | 'brown' | 'pink' | 'rain' | 'cafe' | 'hall' | 'gamma' | 'drone'
    lastActiveAudioMode: 'rain',
    audioVolume: 0.07,
    audioVolumePct: 28,
    staticApiMode: false,
    musicDrawerTab: 'spotify',
    activeTaskId: null,
    tasks: [],
    taskTagFilter: 'all',
    expandedTaskIds: new Set(),
    editingTaskId: null,
    theme: 'obsidian',
    lastKnownDateKey: getLocalDateKey(),

    // FocusTube state
    videoId: '',
    videoTitle: '',
    videoAuthor: '',
    autoFilledTitleVideoId: '',
    studyClockSec: 0,
    studyClockRunning: false,
    studyClockInterval: null,
    lockedTimestampSec: null,
    notesForVideo: [],
    studyQueue: [],

    // Urge Shield state
    urgeRemainingSec: URGE_COOLDOWN_SECONDS,
    urgeInterval: null,
    urgeDiversionMode: 'breath', // 'breath' | 'stroop' | 'reset'
    stroopStreak: 0,
    stroopHits: 0,
    stroopAnswer: '',

    // Telemetry cache
    sessions: [],
    allNotes: [],
    telemetry: null,
    sessionFilter: 'all',

    // Command palette
    cmdSelectedIndex: 0,

    // Study Deck state
    studyBlobUrl: '',
    studyActiveSource: null,
    pinnedSites: [],

    // AI Study Coach interactive state
    coachRunning: false,
    coachQuizAnswered: {},
    coachQuizTotal: 0,
    coachFlashcards: [],
    coachFlashcardIdx: 0,
    coachFlashcardFlipped: false
  };

  // --- Web Audio API Procedural Soundscapes & Binaural Engine (Zero External MP3s) ---
  const audioEngine = {
    ctx: null,
    sourceNode: null,
    gainNode: null,
    extraNodes: [],
    tickTimer: null,

    ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return this.ctx;
    },

    createNoiseBuffer(ctx, mode) {
      const sampleRate = ctx.sampleRate;
      const length = sampleRate * 4;
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const output = buffer.getChannelData(0);

      if (mode === 'brown') {
        let lastOut = 0;
        for (let i = 0; i < length; i += 1) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.015 * white) / 1.015;
          output[i] = Math.max(-0.9, Math.min(0.9, lastOut * 2.4));
        }
      } else {
        // Warm Paul Kellet pink noise base for pink/rain/cafe/hall/gamma
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < length; i += 1) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.07;
          b6 = white * 0.115926;
          output[i] = Math.max(-0.9, Math.min(0.9, sample));
        }
      }
      return buffer;
    },

    setMode(mode) {
      state.audioMode = mode;
      syncAudioButtons();

      if (mode === 'off') {
        this.stop();
        return;
      }

      const ctx = this.ensureContext();
      if (!ctx) {
        showToast('Web Audio API unavailable in this browser.');
        return;
      }

      this.stop();

      const gain = ctx.createGain();
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, state.audioVolume), now + 0.42);
      gain.connect(ctx.destination);
      this.gainNode = gain;

      if (mode === 'calm852') {
        // 852 Hz Solfeggio Calm Tone at gentle gain + soft low-passed pink air bed + slow breathing LFO
        const airSrc = ctx.createBufferSource();
        airSrc.buffer = this.createNoiseBuffer(ctx, 'pink');
        airSrc.loop = true;
        const airLp = ctx.createBiquadFilter();
        airLp.type = 'lowpass';
        airLp.frequency.setValueAtTime(420, now);
        airLp.Q.setValueAtTime(0.5, now);
        const airGain = ctx.createGain();
        airGain.gain.setValueAtTime(0.24, now);
        airSrc.connect(airLp);
        airLp.connect(airGain);
        airGain.connect(gain);
        airSrc.start(now);
        this.sourceNode = airSrc;

        const toneOsc = ctx.createOscillator();
        toneOsc.type = 'sine';
        toneOsc.frequency.setValueAtTime(852, now);
        const toneLp = ctx.createBiquadFilter();
        toneLp.type = 'lowpass';
        toneLp.frequency.setValueAtTime(1200, now);
        const toneGain = ctx.createGain();
        toneGain.gain.setValueAtTime(0.085, now);

        const breathLfo = ctx.createOscillator();
        breathLfo.frequency.setValueAtTime(0.1, now);
        const breathDepth = ctx.createGain();
        breathDepth.gain.setValueAtTime(0.015, now);
        breathLfo.connect(breathDepth);
        breathDepth.connect(toneGain.gain);
        breathLfo.start(now);

        toneOsc.connect(toneLp);
        toneLp.connect(toneGain);
        toneGain.connect(gain);
        toneOsc.start(now);

        this.extraNodes.push(airLp, airGain, toneOsc, toneLp, toneGain, breathLfo, breathDepth);
        return;
      }

      if (mode === 'drone') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(280, now);
        filter.Q.setValueAtTime(0.6, now);
        filter.connect(gain);
        this.extraNodes.push(filter);

        [
          { freq: 110, type: 'sine', level: 0.40 },
          { freq: 165, type: 'sine', level: 0.15 },
          { freq: 220, type: 'sine', level: 0.07 }
        ].forEach((voice) => {
          const osc = ctx.createOscillator();
          const vGain = ctx.createGain();
          osc.type = voice.type;
          osc.frequency.setValueAtTime(voice.freq, now);
          vGain.gain.setValueAtTime(voice.level, now);
          osc.connect(vGain);
          vGain.connect(filter);
          osc.start(now);
          this.extraNodes.push(osc, vGain);
        });
        return;
      }

      if (mode === 'gamma') {
        // Gentle 40Hz Binaural beat (200Hz L / 240Hz R) + warm filtered pink air bed
        const airSrc = ctx.createBufferSource();
        airSrc.buffer = this.createNoiseBuffer(ctx, 'pink');
        airSrc.loop = true;
        const airFilter = ctx.createBiquadFilter();
        airFilter.type = 'lowpass';
        airFilter.frequency.setValueAtTime(520, now);
        airFilter.Q.setValueAtTime(0.5, now);
        const airGain = ctx.createGain();
        airGain.gain.setValueAtTime(0.34, now);
        airSrc.connect(airFilter);
        airFilter.connect(airGain);
        airGain.connect(gain);
        airSrc.start(now);
        this.sourceNode = airSrc;
        this.extraNodes.push(airFilter, airGain);

        [
          { freq: 200, pan: -0.85 },
          { freq: 240, pan: 0.85 }
        ].forEach((tone) => {
          const osc = ctx.createOscillator();
          const tGain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(tone.freq, now);
          tGain.gain.setValueAtTime(0.10, now);
          osc.connect(tGain);
          if (typeof ctx.createStereoPanner === 'function') {
            const panner = ctx.createStereoPanner();
            panner.pan.setValueAtTime(tone.pan, now);
            tGain.connect(panner);
            panner.connect(gain);
            this.extraNodes.push(panner);
          } else {
            tGain.connect(gain);
          }
          osc.start(now);
          this.extraNodes.push(osc, tGain);
        });
        return;
      }

      const buffer = this.createNoiseBuffer(ctx, mode);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      if (mode === 'rain') {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(220, now);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1050, now);
        lp.Q.setValueAtTime(0.5, now);

        const modGain = ctx.createGain();
        modGain.gain.setValueAtTime(0.8, now);
        const lfo = ctx.createOscillator();
        const lfoDepth = ctx.createGain();
        lfo.frequency.setValueAtTime(0.16, now);
        lfoDepth.gain.setValueAtTime(0.11, now);
        lfo.connect(lfoDepth);
        lfoDepth.connect(modGain.gain);
        lfo.start(now);

        src.connect(hp);
        hp.connect(lp);
        lp.connect(modGain);
        modGain.connect(gain);
        src.start(now);
        this.sourceNode = src;
        this.extraNodes.push(hp, lp, modGain, lfo, lfoDepth);
        return;
      }

      if (mode === 'cafe') {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(420, now);
        lp.Q.setValueAtTime(0.5, now);
        const peak = ctx.createBiquadFilter();
        peak.type = 'peaking';
        peak.frequency.setValueAtTime(580, now);
        peak.gain.setValueAtTime(1.8, now);

        const murmurGain = ctx.createGain();
        murmurGain.gain.setValueAtTime(0.88, now);
        const lfo = ctx.createOscillator();
        const lfoDepth = ctx.createGain();
        lfo.frequency.setValueAtTime(0.12, now);
        lfoDepth.gain.setValueAtTime(0.12, now);
        lfo.connect(lfoDepth);
        lfoDepth.connect(murmurGain.gain);
        lfo.start(now);

        src.connect(lp);
        lp.connect(peak);
        peak.connect(murmurGain);
        murmurGain.connect(gain);
        src.start(now);
        this.sourceNode = src;
        this.extraNodes.push(lp, peak, murmurGain, lfo, lfoDepth);
        return;
      }

      if (mode === 'hall') {
        // Warm HVAC hum (58Hz + 116Hz) + soft low-passed room air + subtle 60 BPM pulse
        const airLp = ctx.createBiquadFilter();
        airLp.type = 'lowpass';
        airLp.frequency.setValueAtTime(300, now);
        airLp.Q.setValueAtTime(0.5, now);
        const airGain = ctx.createGain();
        airGain.gain.setValueAtTime(0.42, now);
        src.connect(airLp);
        airLp.connect(airGain);
        airGain.connect(gain);
        src.start(now);
        this.sourceNode = src;
        this.extraNodes.push(airLp, airGain);

        [58, 116].forEach((hz, idx) => {
          const hum = ctx.createOscillator();
          const humGain = ctx.createGain();
          hum.type = 'sine';
          hum.frequency.setValueAtTime(hz, now);
          humGain.gain.setValueAtTime(idx === 0 ? 0.11 : 0.035, now);
          hum.connect(humGain);
          humGain.connect(gain);
          hum.start(now);
          this.extraNodes.push(hum, humGain);
        });

        this.tickTimer = setInterval(() => {
          if (!this.ctx || !this.gainNode || state.audioMode !== 'hall') return;
          const t = this.ctx.currentTime;
          const tickOsc = this.ctx.createOscillator();
          const tickGain = this.ctx.createGain();
          tickOsc.type = 'sine';
          tickOsc.frequency.setValueAtTime(880, t);
          tickGain.gain.setValueAtTime(0.0001, t);
          tickGain.gain.linearRampToValueAtTime(0.014, t + 0.006);
          tickGain.gain.linearRampToValueAtTime(0.0001, t + 0.035);
          tickOsc.connect(tickGain);
          tickGain.connect(this.gainNode);
          tickOsc.start(t);
          tickOsc.stop(t + 0.04);
        }, 1000);
        return;
      }

      // Warm low-pass filtered brown or pink noise (soft on headphones)
      const toneLp = ctx.createBiquadFilter();
      toneLp.type = 'lowpass';
      toneLp.frequency.setValueAtTime(mode === 'brown' ? 420 : 680, now);
      toneLp.Q.setValueAtTime(0.45, now);
      src.connect(toneLp);
      toneLp.connect(gain);
      src.start(now);
      this.sourceNode = src;
      this.extraNodes.push(toneLp);
    },

    setVolumePct(pct, persist = true) {
      const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      state.audioVolumePct = clamped;
      state.audioVolume = clamped === 0 ? 0.0001 : (clamped / 100) * 0.25;

      if ($('topbar-audio-volume')) $('topbar-audio-volume').value = String(clamped);
      if ($('noise-volume')) $('noise-volume').value = String(clamped);
      if ($('topbar-audio-pct')) $('topbar-audio-pct').textContent = `${clamped}%`;

      if (this.gainNode && this.ctx) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        this.gainNode.gain.setTargetAtTime(state.audioVolume, this.ctx.currentTime, 0.05);
      }
      if (persist && typeof localApiStore !== 'undefined') {
        const cur = localApiStore.readJson('prefs', {});
        localApiStore.writeJson('prefs', { ...cur, audioVolumePct: clamped, canvasTheme: state.canvasTheme });
      }
    },

    stop() {
      if (this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
      const prevGain = this.gainNode;
      const prevSource = this.sourceNode;
      const prevExtras = this.extraNodes;
      this.gainNode = null;
      this.sourceNode = null;
      this.extraNodes = [];

      const disposeAll = () => {
        if (prevSource) {
          try {
            prevSource.stop();
            prevSource.disconnect();
          } catch (_) {
            // ignore already stopped node
          }
        }
        for (const node of prevExtras) {
          try {
            if (typeof node.stop === 'function') node.stop();
            node.disconnect();
          } catch (_) {
            // ignore already stopped node
          }
        }
        if (prevGain) {
          try {
            prevGain.disconnect();
          } catch (_) {
            // ignore
          }
        }
      };

      if (prevGain && this.ctx && this.ctx.state === 'running') {
        try {
          const t = this.ctx.currentTime;
          prevGain.gain.cancelScheduledValues(t);
          prevGain.gain.setValueAtTime(Math.max(0.0001, prevGain.gain.value), t);
          prevGain.gain.linearRampToValueAtTime(0.0001, t + 0.18);
          setTimeout(disposeAll, 210);
          return;
        } catch (_) {
          // fallback to immediate dispose
        }
      }
      disposeAll();
    },

    chime() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(528, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.6);
    },

    softBell() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [392, 587.33].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.08 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.7);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.75);
      });
    }
  };

  // --- Lightweight Ambient Focus Canvas Engine ---
  const ambientCanvas = {
    rafId: null,
    particles: [],
    t: 0,

    initParticles(w, h) {
      this.particles = Array.from({ length: 42 }, (_, idx) => ({
        x: Math.random() * w,
        y: Math.random() * h,
        speed: 0.45 + Math.random() * 1.1,
        len: 10 + Math.random() * 22,
        angle: (idx / 42) * Math.PI * 2,
        radius: 65 + (idx % 6) * 44
      }));
    },

    resize() {
      const canvas = $('ambient-canvas');
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.floor(window.innerWidth * dpr);
      const h = Math.floor(window.innerHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      if (!this.particles.length) this.initParticles(w, h);
    },

    setTheme(theme) {
      state.canvasTheme = theme;
      if (typeof localApiStore !== 'undefined') {
        const cur = localApiStore.readJson('prefs', {});
        localApiStore.writeJson('prefs', { ...cur, audioVolumePct: state.audioVolumePct, canvasTheme: theme });
      }
      document.querySelectorAll('[data-canvas-theme]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.canvasTheme === theme);
      });

      const canvas = $('ambient-canvas');
      if (!canvas) return;
      const reducedMotion = Boolean(
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );

      if (theme === 'off' || reducedMotion) {
        if (this.rafId) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      this.resize();
      if (!this.rafId) {
        const loop = () => {
          const stillReduced = Boolean(
            window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
          );
          if (state.canvasTheme === 'off' || stillReduced) {
            this.rafId = null;
            const ctx = canvas.getContext('2d');
            if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
            return;
          }
          this.draw();
          this.rafId = requestAnimationFrame(loop);
        };
        this.rafId = requestAnimationFrame(loop);
      }
    },

    draw() {
      const canvas = $('ambient-canvas');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const audioBoost = state.audioMode === 'off' ? 1 : 1 + Math.min(0.9, state.audioVolume * 2.4);
      this.t += 0.012 * audioBoost;

      ctx.clearRect(0, 0, w, h);

      if (state.canvasTheme === 'aurora') {
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 0.85);
        const cx = w * (0.5 + 0.08 * Math.sin(this.t * 0.35));
        const cy = h * (0.35 + 0.06 * Math.cos(this.t * 0.25));
        const r = Math.max(w, h) * (0.38 + 0.08 * pulse);
        const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, r);
        const alpha = (0.06 + 0.05 * pulse) * audioBoost;
        grad.addColorStop(0, `rgba(94, 234, 212, ${Math.min(0.2, alpha)})`);
        grad.addColorStop(0.55, `rgba(56, 189, 248, ${Math.min(0.1, alpha * 0.6)})`);
        grad.addColorStop(1, 'rgba(6, 7, 10, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      } else if (state.canvasTheme === 'rain') {
        ctx.lineWidth = 1;
        for (const p of this.particles) {
          p.y += p.speed * 1.4 * audioBoost;
          if (p.y - p.len > h) {
            p.y = -p.len;
            p.x = Math.random() * w;
          }
          ctx.strokeStyle = `rgba(94, 234, 212, ${state.audioMode === 'off' ? 0.14 : 0.24})`;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x, p.y + p.len);
          ctx.stroke();
        }
      } else if (state.canvasTheme === 'orbit') {
        const cx = w / 2;
        const cy = h / 2;
        const scale = Math.min(w, h) / 620;
        for (let ring = 1; ring <= 4; ring += 1) {
          ctx.strokeStyle = 'rgba(94, 234, 212, 0.06)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, ring * 68 * scale, 0, Math.PI * 2);
          ctx.stroke();
        }
        for (const p of this.particles) {
          p.angle += 0.0022 * p.speed * audioBoost;
          const rx = cx + Math.cos(p.angle) * p.radius * scale;
          const ry = cy + Math.sin(p.angle) * p.radius * scale;
          ctx.fillStyle = `rgba(94, 234, 212, ${state.audioMode === 'off' ? 0.22 : 0.36})`;
          ctx.beginPath();
          ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (state.canvasTheme === 'ribbon') {
        // Subtle perspective grid below horizon
        const horizonY = h * 0.56;
        const vanishX = w * 0.5;
        ctx.save();
        ctx.strokeStyle = 'rgba(94, 234, 212, 0.05)';
        ctx.lineWidth = 1;

        for (let i = -6; i <= 6; i += 1) {
          const bottomX = vanishX + i * (w * 0.14);
          ctx.beginPath();
          ctx.moveTo(vanishX + i * 18, horizonY);
          ctx.lineTo(bottomX, h);
          ctx.stroke();
        }

        for (let row = 0; row < 6; row += 1) {
          const frac = Math.pow((row + 1) / 6, 1.7);
          const y = horizonY + frac * (h - horizonY);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }

        // Flowing luminous cyan-to-violet wave ribbons
        const ribbonGrad = ctx.createLinearGradient(0, 0, w, 0);
        ribbonGrad.addColorStop(0, 'rgba(34, 211, 238, 0.28)');
        ribbonGrad.addColorStop(0.5, 'rgba(99, 102, 241, 0.32)');
        ribbonGrad.addColorStop(1, 'rgba(168, 85, 247, 0.28)');

        ctx.shadowBlur = 16;
        ctx.shadowColor = 'rgba(139, 92, 246, 0.26)';
        ctx.strokeStyle = ribbonGrad;

        for (let layer = 0; layer < 3; layer += 1) {
          const baseY = h * (0.4 + layer * 0.055);
          const amp = (24 + layer * 10) * audioBoost;
          const phase = this.t * (0.65 + layer * 0.14) + layer * 1.3;
          ctx.lineWidth = 2.1 - layer * 0.45;
          ctx.globalAlpha = (0.72 - layer * 0.16) * Math.min(1.25, audioBoost);

          ctx.beginPath();
          const steps = 48;
          for (let s = 0; s <= steps; s += 1) {
            const u = s / steps;
            const x = u * w;
            const y =
              baseY +
              Math.sin(u * Math.PI * 2.4 + phase) * amp +
              Math.cos(u * Math.PI * 1.2 - phase * 0.7) * (amp * 0.45);
            if (s === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  };

  const CURATED_LECTURES = [
    {
      video_id: 'eMlx5fFNoYc',
      title: 'Attention in Transformers, step-by-step',
      author: '3Blue1Brown',
      tags: 'ai transformers attention deep learning'
    },
    {
      video_id: 'aircAruvnKk',
      title: 'But what is a neural network?',
      author: '3Blue1Brown',
      tags: 'ai neural networks ml calculus'
    },
    {
      video_id: 'cQP8WApzIQQ',
      title: 'MIT 6.824 Distributed Systems: Lecture 1',
      author: 'MIT OpenCourseWare',
      tags: 'cs distributed systems mit mapreduce'
    },
    {
      video_id: 'HtSuA80QTyo',
      title: 'MIT 6.006 Algorithms: Algorithmic Thinking',
      author: 'MIT OpenCourseWare',
      tags: 'cs dsa algorithms vtu data structures'
    },
    {
      video_id: 'fNk_zzaMoSs',
      title: 'Vectors & Linear Algebra Essence',
      author: '3Blue1Brown',
      tags: 'math linear algebra vtu vectors matrices'
    },
    {
      video_id: 'oeYBdghaIjc',
      title: 'CMU 15-445 Relational Model & SQL',
      author: 'CMU Database Group',
      tags: 'cs dbms sql databases vtu'
    }
  ];

  // --- Utilities ---
  const $ = (id) => document.getElementById(id);

  function formatSec(totalSec) {
    const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rem = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
  }

  function parseTimestampInput(raw) {
    const clean = String(raw || '').trim();
    if (/^\d+$/.test(clean)) return Math.max(0, Number.parseInt(clean, 10));
    const parts = clean.split(':').map((p) => Number.parseInt(p, 10));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  function extractYouTubeId(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
    if (/\s/.test(raw)) return null;

    try {
      const hasProto = /^https?:\/\//i.test(raw);
      if (!hasProto && !raw.includes('.')) return null;
      const url = new URL(hasProto ? raw : `https://${raw}`);
      const host = url.hostname.toLowerCase();
      const isShort = host === 'youtu.be' || host === 'www.youtu.be';
      const isYt =
        host === 'youtube.com' ||
        host === 'www.youtube.com' ||
        host === 'm.youtube.com' ||
        host === 'music.youtube.com' ||
        host === 'youtube-nocookie.com' ||
        host === 'www.youtube-nocookie.com';

      if (isShort) {
        const seg = url.pathname.split('/').filter(Boolean)[0];
        return seg && /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
      }
      if (isYt) {
        const v = url.searchParams.get('v');
        if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
        const parts = url.pathname.split('/').filter(Boolean);
        if (parts.length >= 2 && ['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
          return /^[A-Za-z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
        }
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Lightweight XSS-safe Markdown subset renderer for study notes.
   */
  function renderSafeMarkdown(text) {
    const escaped = escapeHtml(text);
    const lines = escaped.split(/\r?\n/);
    const htmlParts = [];
    let inList = false;

    const inlineFormat = (line) =>
      line
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
        continue;
      }
      if (line.startsWith('- ') || line.startsWith('* ')) {
        if (!inList) {
          htmlParts.push('<ul>');
          inList = true;
        }
        htmlParts.push(`<li>${inlineFormat(line.slice(2))}</li>`);
      } else {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
        if (line.startsWith('### ')) {
          htmlParts.push(`<p><strong>${inlineFormat(line.slice(4))}</strong></p>`);
        } else {
          htmlParts.push(`<p>${inlineFormat(line)}</p>`);
        }
      }
    }
    if (inList) htmlParts.push('</ul>');
    return htmlParts.join('');
  }

  let toastTimer = null;
  function showToast(message) {
    const el = $('hud-toast');
    el.textContent = message;
    el.classList.remove('is-hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('is-hidden'), 2800);
  }

  // --- LocalStorage API Fallback for Static Hosting (Cloudflare Pages) ---
  const localApiStore = (() => {
    const PREFIX = 'doshe_v1_';
    const mem = new Map();

    function readJson(key, fallback) {
      try {
        const raw = window.localStorage ? window.localStorage.getItem(PREFIX + key) : mem.get(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (_) {
        return mem.get(key) || fallback;
      }
    }

    function writeJson(key, val) {
      try {
        if (window.localStorage) {
          window.localStorage.setItem(PREFIX + key, JSON.stringify(val));
        } else {
          mem.set(key, JSON.stringify(val));
        }
      } catch (_) {
        mem.set(key, JSON.stringify(val));
      }
    }

    function nextId(table) {
      const counters = readJson('counters', {});
      const id = (Number(counters[table]) || 0) + 1;
      counters[table] = id;
      writeJson('counters', counters);
      return id;
    }

    function computeTelemetry(sessions, notes, urges) {
      const totalSessions = sessions.length;
      const completedSessions = sessions.filter((s) => s.status === 'completed').length;
      const abandonedSessions = sessions.filter((s) => s.status === 'abandoned').length;
      const activeSessions = sessions.filter((s) => s.status === 'active').length;
      const finished = sessions.filter((s) => s.status !== 'active');
      const totalMinutes = Number(
        finished.reduce((acc, s) => acc + (Number(s.actual_minutes) || 0), 0).toFixed(1)
      );
      const completedTargetMinutes = sessions
        .filter((s) => s.status === 'completed')
        .reduce((acc, s) => acc + (Number(s.target_minutes) || 0), 0);
      const totalTabSwitches = sessions.reduce((acc, s) => acc + (Number(s.tab_switches) || 0), 0);
      const totalBreaches = sessions.reduce((acc, s) => acc + (Number(s.breaches) || 0), 0);
      const finishedCount = completedSessions + abandonedSessions;
      const completionRate = finishedCount > 0 ? Math.round((completedSessions / finishedCount) * 100) : 0;

      let focusIntegrityPct = 100;
      if (finished.length > 0) {
        const sumIntegrity = finished.reduce((acc, s) => {
          const score = Math.max(0, 100 - (Number(s.tab_switches) || 0) * 5 - (Number(s.breaches) || 0) * 15);
          return acc + score;
        }, 0);
        focusIntegrityPct = Math.max(0, Math.min(100, Math.round(sumIntegrity / finished.length)));
      }

      const uniqueVideos = new Set(notes.map((n) => n.video_id));
      const urgesResisted = urges.filter((u) => u.outcome === 'resisted' || u.outcome === 'pivoted').length;

      const cutoffMs = Date.now() - 6 * 86400000;
      const dayBuckets = new Map();
      for (const s of sessions) {
        const ts = Date.parse(s.created_at || '');
        if (!Number.isFinite(ts) || ts < cutoffMs) continue;
        const day = String(s.created_at).slice(0, 10);
        const cur = dayBuckets.get(day) || { day, minutes: 0, sessions: 0 };
        cur.minutes = Number((cur.minutes + (Number(s.actual_minutes) || 0)).toFixed(1));
        cur.sessions += 1;
        dayBuckets.set(day, cur);
      }

      return {
        total_deep_focus_minutes: totalMinutes,
        completed_target_minutes: completedTargetMinutes,
        total_sessions: totalSessions,
        completed_sessions: completedSessions,
        abandoned_sessions: abandonedSessions,
        active_sessions: activeSessions,
        intent_completion_rate: completionRate,
        total_tab_switches: totalTabSwitches,
        total_breaches: totalBreaches,
        focus_integrity_pct: focusIntegrityPct,
        urges_resisted: urgesResisted,
        total_urges: urges.length,
        total_notes: notes.length,
        total_videos: uniqueVideos.size,
        daily_cadence: Array.from(dayBuckets.values()).sort((a, b) => a.day.localeCompare(b.day))
      };
    }

    function runOfflineCoach(body) {
      const start = performance.now();
      const rawMode = String(body.mode || 'study_pack').trim();
      const mode = rawMode === 'pack' ? 'study_pack' : (['summary', 'quiz', 'flashcards', 'plan', 'study_pack'].includes(rawMode) ? rawMode : 'study_pack');
      const title = String(body.videoTitle || body.video_title || (body.videoId || body.video_id ? `Study Stream (${body.videoId || body.video_id})` : 'Study Session')).trim();
      const rawNotes = Array.isArray(body.notes) ? body.notes.filter((n) => n && String(n.note_text || '').trim()) : [];
      const transcript = String(body.transcript || '').trim();
      const intention = String(body.intention || '').trim();

      const combinedInputs = [...rawNotes];
      if (combinedInputs.length < 4 && transcript) {
        transcript
          .split(/\r?\n+|(?<=[.!?])\s+(?=[A-Z0-9])/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 12)
          .slice(0, 12)
          .forEach((line, idx) => combinedInputs.push({ timestamp_sec: idx * 30, note_text: line }));
      }

      const concepts = combinedInputs.slice(0, 12).map((n, idx) => {
        const sec = Math.max(0, Math.floor(Number(n.timestamp_sec) || 0));
        const clean = String(n.note_text || '').replace(/[`*_#>-]/g, ' ').replace(/\s+/g, ' ').trim();
        const def = clean.match(/^([^:=->]{2,42})\s*(?::|->|=|\s-\s)\s+(.{6,})$/);
        const term = def ? def[1].trim() : (clean.split(/\s+/).find((w) => w.length >= 4) || `Concept ${idx + 1}`);
        const context = def ? def[2].trim() : clean;
        return {
          term,
          context: context || 'Captured study anchor.',
          timestamp_sec: sec,
          timestamp_label: formatSec(sec)
        };
      });

      if (!concepts.length) {
        concepts.push({
          term: 'Core Objective',
          context: intention ? `Primary study focus: ${intention}` : `Structured study review for ${title}`,
          timestamp_sec: 0,
          timestamp_label: '00:00'
        });
      }

      const includeSummary = mode === 'summary' || mode === 'plan' || mode === 'study_pack';
      const includeQuiz = mode === 'quiz' || mode === 'study_pack';
      const includeFlashcards = mode === 'flashcards' || mode === 'study_pack';

      const takeaways = concepts.slice(0, 5).map((c) => `[${c.timestamp_label}] ${c.term}: ${c.context.slice(0, 130)}`);
      const studyPlan = [
        `Recall and explain "${concepts[0].term}" aloud in 2 sentences without checking notes.`,
        concepts.length > 1
          ? `Trace how "${concepts[0].term}" connects to "${concepts[concepts.length - 1].term}" in your own words.`
          : 'Add 2+ concrete timestamped examples from the lecture to widen recall coverage.',
        'Score 100% on the Active Recall Quiz and flip through all Flashcards below.'
      ];

      const summary = includeSummary
        ? {
            headline: `${title} — Offline Synthesis`,
            executive_brief:
              `Synthesized ${concepts.length} concept${concepts.length === 1 ? '' : 's'} from "${title}"` +
              (transcript ? ' using your transcript/context' : '') +
              '. Review takeaways, trace concepts, and test yourself with active recall.',
            key_takeaways: takeaways,
            takeaways,
            concept_map: concepts,
            conceptMap: concepts,
            action_items: studyPlan,
            studyPlan
          }
        : null;

      const fallbackPool = [
        'Deferred for later review without active verification',
        'Unrelated styling detail outside the lecture objective',
        'Passive consumption without conceptual synthesis'
      ];

      const quiz = includeQuiz
        ? concepts.slice(0, 5).map((c, idx) => {
            const siblingDistractors = concepts
              .filter((_, j) => j !== idx)
              .map((o) => o.context.slice(0, 115));
            const correct = c.context.slice(0, 115);
            const options = [correct];
            for (const candidate of [...siblingDistractors, ...fallbackPool]) {
              if (options.length >= 4) break;
              if (candidate && !options.includes(candidate)) options.push(candidate);
            }
            const ansIdx = idx % options.length;
            if (ansIdx !== 0) {
              const tmp = options[0];
              options[0] = options[ansIdx];
              options[ansIdx] = tmp;
            }
            return {
              id: `q-${idx + 1}`,
              timestamp_sec: c.timestamp_sec,
              timestamp_label: c.timestamp_label,
              question: `In "${title}", what best captures "${c.term}"?`,
              prompt: `In "${title}", what best captures "${c.term}"?`,
              options,
              correctIndex: ansIdx,
              answer_index: ansIdx,
              explanation: `Grounded at @ ${c.timestamp_label}: ${c.context}`
            };
          })
        : [];

      const flashcards = includeFlashcards
        ? concepts.slice(0, 6).map((c, idx) => ({
            id: `fc-${idx + 1}`,
            front: `Explain "${c.term}" in the context of ${title}`,
            back: `${c.context}${c.timestamp_sec > 0 ? ` (@ ${c.timestamp_label})` : ''}`
          }))
        : [];

      return {
        api_version: 'v1',
        engine: 'doshe-client-offline-v1',
        ai_provider: 'offline',
        fallback_used: true,
        latency_ms: Math.max(1, Math.round(performance.now() - start)),
        mode,
        summary,
        studyPlan: includeSummary ? studyPlan : [],
        quiz,
        flashcards
      };
    }

    function request(url, options = {}) {
      const method = String(options.method || 'GET').toUpperCase();
      const parsedUrl = new URL(url, window.location.origin);
      const pathname = parsedUrl.pathname;
      const body = options.body ? JSON.parse(options.body) : {};
      const now = new Date().toISOString();

      if (pathname === '/api/health' && method === 'GET') {
        return { ok: true, service: 'doshe', storage: 'localStorage', timestamp: now };
      }

      if (pathname === '/api/sessions') {
        const sessions = readJson('sessions', []);
        const notes = readJson('notes', []);
        const urges = readJson('urges', []);
        if (method === 'GET') {
          const limit = Number.parseInt(parsedUrl.searchParams.get('limit') || '60', 10) || 60;
          const sorted = [...sessions].sort((a, b) => b.id - a.id).slice(0, limit);
          return { sessions: sorted, telemetry: computeTelemetry(sessions, notes, urges) };
        }
        if (method === 'POST') {
          const intention = String(body.intention || '').trim();
          if (!intention) throw new Error('intention is required.');
          const session = {
            id: nextId('sessions'),
            intention,
            target_minutes: Number(body.target_minutes) || 25,
            actual_minutes: Number(body.actual_minutes) || 0,
            status: body.status || 'active',
            reflection: String(body.reflection || '').trim(),
            tab_switches: Number(body.tab_switches) || 0,
            strict_mode: Boolean(body.strict_mode),
            breaches: Number(body.breaches) || 0,
            task_id: body.task_id ? Number(body.task_id) : null,
            created_at: now,
            updated_at: now
          };
          sessions.push(session);
          writeJson('sessions', sessions);
          return { session };
        }
      }

      const sessMatch = pathname.match(/^\/api\/sessions\/(\d+)$/);
      if (sessMatch && method === 'PATCH') {
        const id = Number(sessMatch[1]);
        const sessions = readJson('sessions', []);
        const idx = sessions.findIndex((s) => s.id === id);
        if (idx === -1) throw new Error('Session not found.');
        const prev = sessions[idx];
        const nextStatus = body.status !== undefined ? body.status : prev.status;
        const updated = {
          ...prev,
          ...(body.intention !== undefined ? { intention: String(body.intention).trim() } : {}),
          ...(body.target_minutes !== undefined ? { target_minutes: Number(body.target_minutes) } : {}),
          ...(body.actual_minutes !== undefined ? { actual_minutes: Number(Number(body.actual_minutes).toFixed(1)) } : {}),
          ...(body.status !== undefined ? { status: nextStatus } : {}),
          ...(body.reflection !== undefined ? { reflection: String(body.reflection).trim() } : {}),
          ...(body.tab_switches !== undefined ? { tab_switches: Number(body.tab_switches) } : {}),
          ...(body.breaches !== undefined ? { breaches: Number(body.breaches) } : {}),
          updated_at: now
        };
        if (prev.status !== 'completed' && nextStatus === 'completed' && updated.task_id) {
          const tasks = readJson('tasks', []);
          const tIdx = tasks.findIndex((t) => t.id === updated.task_id);
          if (tIdx !== -1) {
            tasks[tIdx] = {
              ...tasks[tIdx],
              completed_sprints: (Number(tasks[tIdx].completed_sprints) || 0) + 1
            };
            writeJson('tasks', tasks);
          }
        }
        sessions[idx] = updated;
        writeJson('sessions', sessions);
        return { session: updated };
      }

      if (pathname === '/api/notes') {
        const notes = readJson('notes', []);
        if (method === 'GET') {
          const vid = parsedUrl.searchParams.get('video_id');
          const filtered = vid ? notes.filter((n) => n.video_id === vid) : notes;
          const sorted = [...filtered].sort((a, b) =>
            vid ? a.timestamp_sec - b.timestamp_sec || a.id - b.id : b.id - a.id
          );
          return { notes: sorted };
        }
        if (method === 'POST') {
          const noteText = String(body.note_text || '').trim();
          const videoId = String(body.video_id || '').trim();
          if (!videoId || !noteText) throw new Error('video_id and note_text are required.');
          const note = {
            id: nextId('notes'),
            video_id: videoId,
            video_title: String(body.video_title || `Study Stream (${videoId})`).trim(),
            timestamp_sec: Math.max(0, Math.floor(Number(body.timestamp_sec) || 0)),
            note_text: noteText,
            created_at: now
          };
          notes.push(note);
          writeJson('notes', notes);
          return { note };
        }
      }

      const noteMatch = pathname.match(/^\/api\/notes\/(\d+)$/);
      if (noteMatch && method === 'DELETE') {
        const id = Number(noteMatch[1]);
        const notes = readJson('notes', []);
        writeJson('notes', notes.filter((n) => n.id !== id));
        return { deleted: true, id };
      }

      if (pathname === '/api/queue') {
        const queue = readJson('queue', []);
        if (method === 'GET') {
          const sorted = [...queue].sort((a, b) => (a.completed - b.completed) || (b.id - a.id));
          return { queue: sorted };
        }
        if (method === 'POST') {
          const vid = extractYouTubeId(body.video_id || body.url || '');
          if (!vid) throw new Error('Valid YouTube URL or 11-character video_id is required.');
          const item = {
            id: nextId('queue'),
            video_id: vid,
            video_title: String(body.video_title || `Study Stream (${vid})`).trim(),
            author_name: String(body.author_name || '').trim(),
            url: String(body.url || `https://www.youtube.com/watch?v=${vid}`).trim(),
            completed: 0,
            created_at: now
          };
          queue.push(item);
          writeJson('queue', queue);
          return { item };
        }
      }

      const queueMatch = pathname.match(/^\/api\/queue\/(\d+)$/);
      if (queueMatch) {
        const id = Number(queueMatch[1]);
        const queue = readJson('queue', []);
        if (method === 'PATCH') {
          const idx = queue.findIndex((q) => q.id === id);
          if (idx === -1) throw new Error('Queue item not found.');
          queue[idx] = {
            ...queue[idx],
            ...(body.completed !== undefined ? { completed: body.completed ? 1 : 0 } : {}),
            ...(body.video_title !== undefined ? { video_title: String(body.video_title).trim() } : {}),
            ...(body.author_name !== undefined ? { author_name: String(body.author_name).trim() } : {})
          };
          writeJson('queue', queue);
          return { item: queue[idx] };
        }
        if (method === 'DELETE') {
          writeJson('queue', queue.filter((q) => q.id !== id));
          return { deleted: true, id };
        }
      }

      if (pathname === '/api/urges') {
        const urges = readJson('urges', []);
        if (method === 'GET') {
          return { urges: [...urges].sort((a, b) => b.id - a.id) };
        }
        if (method === 'POST') {
          const urge = {
            id: nextId('urges'),
            trigger_source: String(body.trigger_source || 'Feed Impulse').trim(),
            diversion_mode: String(body.diversion_mode || 'breath').trim(),
            cooldown_seconds: Number(body.cooldown_seconds) || 15,
            outcome: String(body.outcome || 'resisted').trim(),
            note: String(body.note || '').trim(),
            created_at: now
          };
          urges.push(urge);
          writeJson('urges', urges);
          return { urge };
        }
      }

      if (pathname === '/api/tasks') {
        const normalizeTask = (t) => ({
          ...t,
          priority: t.priority === 'med' ? 'medium' : (['high', 'medium', 'low'].includes(t.priority) ? t.priority : 'medium'),
          is_top3: t.is_top3 ? 1 : 0,
          isDaily: Boolean(t.isDaily ?? t.is_daily),
          is_daily: Boolean(t.isDaily ?? t.is_daily),
          streak: Number(t.streak) || 0,
          lastCompletedDate: t.lastCompletedDate ?? t.last_completed_date ?? null,
          last_completed_date: t.lastCompletedDate ?? t.last_completed_date ?? null,
          dueDate: t.dueDate ?? t.due_date ?? null,
          due_date: t.dueDate ?? t.due_date ?? null,
          subtasks: Array.isArray(t.subtasks) ? t.subtasks : []
        });

        let tasks = readJson('tasks', []).map(normalizeTask);
        const today = getLocalDateKey();
        const yesterday = getYesterdayDateKey(today);
        let rolledOver = false;
        tasks = tasks.map((t) => {
          if (t.isDaily && t.lastCompletedDate && t.lastCompletedDate < today) {
            rolledOver = true;
            const keepStreak = t.lastCompletedDate === yesterday ? t.streak : 0;
            return { ...t, status: 'todo', streak: keepStreak };
          }
          return t;
        });
        if (rolledOver) writeJson('tasks', tasks);

        if (method === 'GET') {
          const sorted = [...tasks].sort(
            (a, b) => ((a.status === 'done') - (b.status === 'done')) || (b.is_top3 - a.is_top3) || (b.id - a.id)
          );
          return { tasks: sorted };
        }
        if (method === 'POST') {
          const title = String(body.title || '').trim();
          if (!title) throw new Error('Task title is required.');
          const wantsTop3 = Boolean(body.is_top3);
          const activeTop3 = tasks.filter((t) => t.is_top3 && t.status === 'todo').length;
          if (wantsTop3 && activeTop3 >= 3) {
            throw new Error('Daily Top-3 is full (max 3 active tasks). Unpin one first.');
          }
          const rawPrio = String(body.priority || 'medium').toLowerCase();
          const priority = rawPrio === 'med' ? 'medium' : (['high', 'medium', 'low'].includes(rawPrio) ? rawPrio : 'medium');
          const due = body.dueDate ?? body.due_date ?? null;
          const isDaily = Boolean(body.isDaily ?? body.is_daily);
          const subtasks = Array.isArray(body.subtasks) ? body.subtasks : [];
          const task = normalizeTask({
            id: nextId('tasks'),
            title,
            tag: ['Study', 'Build', 'Personal'].includes(body.tag) ? body.tag : 'Study',
            priority,
            est_sprints: Math.max(1, Math.min(20, Number(body.est_sprints) || 1)),
            completed_sprints: 0,
            is_top3: wantsTop3 ? 1 : 0,
            status: 'todo',
            isDaily,
            streak: 0,
            lastCompletedDate: null,
            dueDate: due || null,
            subtasks,
            created_at: now
          });
          tasks.push(task);
          writeJson('tasks', tasks);
          return { task };
        }
      }

      const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
      if (taskMatch) {
        const id = Number(taskMatch[1]);
        const tasks = readJson('tasks', []);
        if (method === 'PATCH') {
          const idx = tasks.findIndex((t) => t.id === id);
          if (idx === -1) throw new Error('Task not found.');
          const prev = tasks[idx];
          const prevDaily = Boolean(prev.isDaily ?? prev.is_daily);
          const nextDaily = (body.isDaily ?? body.is_daily) !== undefined ? Boolean(body.isDaily ?? body.is_daily) : prevDaily;
          const nextStatus = body.status !== undefined ? body.status : prev.status;
          const nextTop3 = body.is_top3 !== undefined ? (body.is_top3 ? 1 : 0) : prev.is_top3;
          if (nextTop3 && nextStatus === 'todo' && !(prev.is_top3 && prev.status === 'todo')) {
            const activeTop3 = tasks.filter((t) => t.id !== id && t.is_top3 && t.status === 'todo').length;
            if (activeTop3 >= 3) {
              throw new Error('Daily Top-3 is full (max 3 active tasks). Unpin one first.');
            }
          }

          let nextStreak = Number(prev.streak) || 0;
          let nextLastDone = prev.lastCompletedDate ?? prev.last_completed_date ?? null;
          if (body.streak !== undefined && Number.isFinite(Number(body.streak))) {
            nextStreak = Math.max(0, Number(body.streak));
          } else if (nextDaily && nextStatus !== prev.status) {
            const today = getLocalDateKey();
            const yesterday = getYesterdayDateKey(today);
            if (nextStatus === 'done' && nextLastDone !== today) {
              nextStreak += 1;
              nextLastDone = today;
            } else if (nextStatus === 'todo' && nextLastDone === today) {
              nextStreak = Math.max(0, nextStreak - 1);
              nextLastDone = nextStreak > 0 ? yesterday : null;
            }
          }
          if (body.lastCompletedDate !== undefined || body.last_completed_date !== undefined) {
            nextLastDone = body.lastCompletedDate ?? body.last_completed_date ?? null;
          }

          const rawPrio = body.priority !== undefined ? String(body.priority).toLowerCase() : (prev.priority || 'medium');
          const nextPrio = rawPrio === 'med' ? 'medium' : (['high', 'medium', 'low'].includes(rawPrio) ? rawPrio : 'medium');
          const nextDue = (body.dueDate !== undefined || body.due_date !== undefined)
            ? (body.dueDate ?? body.due_date ?? null)
            : (prev.dueDate ?? prev.due_date ?? null);
          const nextSubtasks = Array.isArray(body.subtasks) ? body.subtasks : (Array.isArray(prev.subtasks) ? prev.subtasks : []);

          tasks[idx] = {
            ...prev,
            ...(body.title !== undefined ? { title: String(body.title).trim() } : {}),
            ...(body.tag !== undefined ? { tag: body.tag } : {}),
            ...(body.est_sprints !== undefined ? { est_sprints: Number(body.est_sprints) } : {}),
            ...(body.completed_sprints !== undefined ? { completed_sprints: Number(body.completed_sprints) } : {}),
            priority: nextPrio,
            isDaily: nextDaily,
            is_daily: nextDaily,
            streak: nextStreak,
            lastCompletedDate: nextLastDone,
            last_completed_date: nextLastDone,
            dueDate: nextDue,
            due_date: nextDue,
            subtasks: nextSubtasks,
            is_top3: nextTop3,
            status: nextStatus
          };
          writeJson('tasks', tasks);
          return { task: tasks[idx] };
        }
        if (method === 'DELETE') {
          writeJson('tasks', tasks.filter((t) => t.id !== id));
          return { deleted: true, id };
        }
      }

      if (pathname === '/api/coach' && method === 'POST') {
        return runOfflineCoach(body);
      }

      if (pathname === '/api/yt-search' && method === 'GET') {
        const q = String(parsedUrl.searchParams.get('q') || '').trim();
        if (!q) throw new Error('Missing search query (q).');
        return {
          ok: true,
          configured: false,
          results: [],
          message: 'YOUTUBE_API_KEY is not configured. Paste any YouTube song or playlist URL above, or choose a preset.'
        };
      }

      return {};
    }

    function exportAllData() {
      return {
        sessions: readJson('sessions', []),
        tasks: readJson('tasks', []),
        notes: readJson('notes', []),
        queue: readJson('queue', []),
        urges: readJson('urges', []),
        pinned_sites: readJson('pinned_sites', []),
        target_date: readJson('target_date', null),
        preferences: readJson('prefs', {
          audioVolumePct: state.audioVolumePct,
          canvasTheme: state.canvasTheme
        })
      };
    }

    function importAllData(data) {
      const sessions = Array.isArray(data.sessions) ? data.sessions : [];
      const tasks = Array.isArray(data.tasks)
        ? data.tasks.map((t) => ({
            ...t,
            priority: t?.priority === 'med' ? 'medium' : (t?.priority || 'medium'),
            isDaily: Boolean(t?.isDaily ?? t?.is_daily),
            is_daily: Boolean(t?.isDaily ?? t?.is_daily),
            streak: Number(t?.streak) || 0,
            lastCompletedDate: t?.lastCompletedDate ?? t?.last_completed_date ?? null,
            last_completed_date: t?.lastCompletedDate ?? t?.last_completed_date ?? null,
            dueDate: t?.dueDate ?? t?.due_date ?? null,
            due_date: t?.dueDate ?? t?.due_date ?? null,
            subtasks: Array.isArray(t?.subtasks) ? t.subtasks : []
          }))
        : [];
      const notes = Array.isArray(data.notes) ? data.notes : [];
      const queue = Array.isArray(data.queue) ? data.queue : [];
      const urges = Array.isArray(data.urges) ? data.urges : [];
      const pinnedSites = Array.isArray(data.pinned_sites) ? data.pinned_sites : [];
      const targetDate = data.target_date && typeof data.target_date === 'object' ? data.target_date : null;
      const prefs = data.preferences && typeof data.preferences === 'object' ? data.preferences : null;

      writeJson('sessions', sessions);
      writeJson('tasks', tasks);
      writeJson('notes', notes);
      writeJson('queue', queue);
      writeJson('urges', urges);
      writeJson('pinned_sites', pinnedSites);
      if (targetDate && targetDate.label && targetDate.targetIso) {
        writeJson('target_date', targetDate);
      } else {
        try {
          window.localStorage?.removeItem(PREFIX + 'target_date');
        } catch (_) {
          // ignore
        }
      }
      if (prefs) writeJson('prefs', prefs);

      const maxId = (arr) => arr.reduce((m, r) => Math.max(m, Number(r?.id) || 0), 0);
      writeJson('counters', {
        sessions: maxId(sessions),
        tasks: maxId(tasks),
        notes: maxId(notes),
        queue: maxId(queue),
        urges: maxId(urges)
      });
    }

    return { request, readJson, writeJson, exportAllData, importAllData };
  })();

  async function api(url, options = {}) {
    if (state.staticApiMode) {
      return localApiStore.request(url, options);
    }

    const { headers, ...rest } = options;
    let res;
    try {
      res = await fetch(url, {
        ...rest,
        headers: { 'Content-Type': 'application/json', ...(headers || {}) }
      });
    } catch (_) {
      state.staticApiMode = true;
      return localApiStore.request(url, options);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      state.staticApiMode = true;
      return localApiStore.request(url, options);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error?.message || data.error || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function syncMiniSprintHud() {
    const hud = $('mini-sprint-hud');
    if (!hud) return;
    const isActiveStage = state.focusStage === 'micro' || state.focusStage === 'sprint';
    const shouldShow = isActiveStage && state.activeView !== 'focus';
    hud.classList.toggle('is-hidden', !shouldShow);
    if (!shouldShow) return;

    const remaining = state.focusStage === 'micro' ? state.microRemainingSec : state.sprintRemainingSec;
    const intent = state.currentSession?.intention || (state.focusStage === 'micro' ? '2m Micro-Gate' : 'Deep Focus');
    $('mini-sprint-time').textContent = formatSec(remaining);
    $('mini-sprint-intent').textContent = intent;
    $('mini-sprint-toggle-btn').textContent = state.timerPaused ? 'Resume' : 'Pause';
    hud.classList.toggle('is-paused', state.timerPaused);
  }

  function toggleFocusTimerPause() {
    if (state.focusStage !== 'micro' && state.focusStage !== 'sprint') return;
    state.timerPaused = !state.timerPaused;
    const label = state.timerPaused ? 'Resume' : 'Pause';
    if ($('micro-pause-btn')) $('micro-pause-btn').textContent = label;
    if ($('sprint-pause-btn')) $('sprint-pause-btn').textContent = label;
    syncMiniSprintHud();
  }

  // --- View & Stage Navigation ---
  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.view-panel').forEach((panel) => {
      panel.classList.toggle('is-active', panel.id === `view-${viewName}`);
    });
    syncMiniSprintHud();
    if (viewName === 'telemetry') {
      loadTelemetryAndVault();
    }
  }

  function showFocusStage(stageName) {
    state.focusStage = stageName;
    ['gate', 'micro', 'sprint', 'reflection'].forEach((s) => {
      $(`stage-${s}`).classList.toggle('is-visible', s === stageName);
    });
    syncMiniSprintHud();
  }

  function updateHalo(circleId, ratio) {
    const el = $(circleId);
    if (!el) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    el.style.strokeDasharray = `${HALO_CIRCUMFERENCE}`;
    el.style.strokeDashoffset = `${HALO_CIRCUMFERENCE * (1 - clamped)}`;
  }

  function syncAudioButtons() {
    if (state.audioMode !== 'off') {
      state.lastActiveAudioMode = state.audioMode;
    }
    document.querySelectorAll('[data-audio]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.audio === state.audioMode);
    });
    if ($('topbar-audio-select')) {
      $('topbar-audio-select').value = state.audioMode;
    }
    if ($('topbar-audio-mute')) {
      const isMuted = state.audioMode === 'off';
      $('topbar-audio-mute').textContent = isMuted ? 'Muted' : 'Mute';
      $('topbar-audio-mute').classList.toggle('is-active', !isMuted);
    }
  }

  // --- View 1: Focus Gate, 2m Micro-Commitment, Deep Sprint, Reflection ---
  function clearFocusTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  async function enterMicroGate(intention, minutes, strictMode = false, taskId = state.activeTaskId) {
    state.strictMode = Boolean(strictMode);
    state.activeTaskId = taskId || null;
    state.sprintTabSwitches = 0;
    state.sprintBreaches = 0;

    const created = await api('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({
        intention,
        target_minutes: minutes,
        actual_minutes: 0,
        status: 'active',
        strict_mode: state.strictMode,
        task_id: state.activeTaskId
      })
    });

    state.currentSession = created.session;
    state.timerPaused = false;
    state.microRemainingSec = MICRO_GATE_SECONDS;
    state.microTotalSec = MICRO_GATE_SECONDS;
    state.sprintTotalSec = minutes * 60;
    state.sprintRemainingSec = minutes * 60;
    state.sprintElapsedSec = 0;

    $('micro-intention-text').textContent = intention;
    $('micro-target-label').textContent = `${minutes}m`;
    $('micro-pause-btn').textContent = 'Pause';
    $('micro-strict-badge').classList.toggle('is-hidden', !state.strictMode);
    $('micro-breach-banner').classList.add('is-hidden');
    $('sprint-breach-banner').classList.add('is-hidden');
    renderMicroTick();
    showFocusStage('micro');

    if (state.strictMode && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {
        showToast('Strict Lock active (tab-switch monitoring enabled).');
      });
    }

    clearFocusTimer();
    state.timerInterval = setInterval(() => {
      if (state.timerPaused || state.focusStage !== 'micro') return;
      state.microRemainingSec -= 1;
      renderMicroTick();
      if (state.microRemainingSec <= 0) {
        audioEngine.chime();
        enterDeepSprint();
      }
    }, 1000);
  }

  function renderMicroTick() {
    $('micro-time-display').textContent = formatSec(state.microRemainingSec);
    const meta = [];
    if (state.sprintTabSwitches > 0) meta.push(`${state.sprintTabSwitches} OFF-TAB`);
    if (state.sprintBreaches > 0) meta.push(`${state.sprintBreaches} BREACH`);
    $('micro-elapsed-meta').textContent = meta.length ? meta.join(' · ') : 'ENTRY THRESHOLD';
    updateHalo('micro-halo-circle', state.microRemainingSec / Math.max(1, state.microTotalSec));
    syncMiniSprintHud();
  }

  function enterDeepSprint() {
    clearFocusTimer();
    state.timerPaused = false;
    $('sprint-intention-text').textContent = state.currentSession?.intention || 'Deep Focus';
    $('sprint-pause-btn').textContent = 'Pause';
    $('sprint-strict-badge').classList.toggle('is-hidden', !state.strictMode);
    renderSprintTick();
    showFocusStage('sprint');
    showToast(`Deep Sprint locked (${state.selectedMinutes}m)`);

    state.timerInterval = setInterval(() => {
      if (state.timerPaused || state.focusStage !== 'sprint') return;
      state.sprintElapsedSec += 1;
      state.sprintRemainingSec = Math.max(0, state.sprintTotalSec - state.sprintElapsedSec);
      renderSprintTick();
      if (state.sprintRemainingSec <= 0) {
        audioEngine.chime();
        finishSprint('completed');
      }
    }, 1000);
  }

  function renderSprintTick() {
    $('sprint-time-display').textContent = formatSec(state.sprintRemainingSec);
    const elapsedMin = (state.sprintElapsedSec / 60).toFixed(1);
    const switchPart = state.sprintTabSwitches > 0 ? ` · ${state.sprintTabSwitches} OFF-TAB` : '';
    const breachPart = state.sprintBreaches > 0 ? ` · ${state.sprintBreaches} BREACH` : '';
    $('sprint-elapsed-meta').textContent = `${elapsedMin}m ELAPSED${switchPart}${breachPart}`;
    updateHalo('sprint-halo-circle', state.sprintRemainingSec / state.sprintTotalSec);
    syncMiniSprintHud();
  }

  function computeActualMinutes() {
    return state.focusStage === 'sprint'
      ? Number(Math.max(0.1, state.sprintElapsedSec / 60).toFixed(1))
      : Number(Math.max(0, (MICRO_GATE_SECONDS - state.microRemainingSec) / 60).toFixed(1));
  }

  function syncSessionTelemetryNow(keepalive = false) {
    if (!state.currentSession) return;
    const payload = JSON.stringify({
      actual_minutes: computeActualMinutes(),
      tab_switches: state.sprintTabSwitches,
      breaches: state.sprintBreaches
    });
    if (state.staticApiMode) {
      try {
        localApiStore.request(`/api/sessions/${state.currentSession.id}`, {
          method: 'PATCH',
          body: payload
        });
      } catch (_) {
        // ignore
      }
      return;
    }
    fetch(`/api/sessions/${state.currentSession.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive
    })
      .then((res) => {
        if (!(res.headers.get('content-type') || '').includes('application/json')) {
          state.staticApiMode = true;
          localApiStore.request(`/api/sessions/${state.currentSession.id}`, {
            method: 'PATCH',
            body: payload
          });
        }
      })
      .catch(() => {
        state.staticApiMode = true;
        try {
          localApiStore.request(`/api/sessions/${state.currentSession.id}`, {
            method: 'PATCH',
            body: payload
          });
        } catch (_) {
          // ignore
        }
      });
  }

  function handleFocusLoss(reason) {
    if (state.timerPaused) return;
    if (state.focusStage !== 'micro' && state.focusStage !== 'sprint') return;

    const now = Date.now();
    if (now - state.lastTabSwitchAt < 750) return;
    state.lastTabSwitchAt = now;

    state.sprintTabSwitches += 1;
    if (state.strictMode) {
      recordStrictBreach(reason);
    } else if (state.focusStage === 'micro') {
      renderMicroTick();
    } else {
      renderSprintTick();
    }
    syncSessionTelemetryNow(false);
  }

  function recordStrictBreach(reason) {
    if (!state.strictMode) return;
    if (state.focusStage !== 'micro' && state.focusStage !== 'sprint') return;
    if (state.timerPaused) return;

    state.sprintBreaches += 1;
    if (state.focusStage === 'micro') {
      state.microRemainingSec += 120;
      state.microTotalSec += 120;
    } else {
      state.sprintRemainingSec += 120;
      state.sprintTotalSec += 120;
    }
    audioEngine.softBell();

    const msg = `STRICT PENALTY: +2:00 ADDED FOR OFF-TAB SWITCH (${reason} · Breach #${state.sprintBreaches})`;
    const activeBanner = state.focusStage === 'micro' ? $('micro-breach-banner') : $('sprint-breach-banner');
    if (activeBanner) {
      activeBanner.textContent = msg;
      activeBanner.classList.remove('is-hidden');
    }

    if (state.focusStage === 'micro') renderMicroTick();
    else renderSprintTick();
  }

  async function finishSprint(status) {
    clearFocusTimer();
    $('early-complete-confirm')?.classList.add('is-hidden');
    if (state.audioMode !== 'off') {
      audioEngine.setMode('off');
    }

    if (document.fullscreenElement && document.exitFullscreen) {
      state.exitingFullscreenCleanly = true;
      document.exitFullscreen().catch(() => {}).finally(() => {
        state.exitingFullscreenCleanly = false;
      });
    }

    const actualMinutes = computeActualMinutes();

    if (state.currentSession) {
      try {
        const res = await api(`/api/sessions/${state.currentSession.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status,
            actual_minutes: actualMinutes,
            tab_switches: state.sprintTabSwitches,
            breaches: state.sprintBreaches
          })
        });
        state.currentSession = res.session;
        if (res.task) {
          refreshTasks();
        }
      } catch (err) {
        showToast(`Sync error: ${err.message}`);
      }
    }

    const pill = $('reflection-status-pill');
    pill.textContent = status.toUpperCase();
    pill.className = `mono-pill ${status === 'completed' ? 'accent' : 'danger'}`;

    $('reflection-intention-title').textContent = state.currentSession?.intention || 'Session Logged';
    $('reflection-target').textContent = `${state.selectedMinutes}m`;
    $('reflection-actual').textContent = `${actualMinutes}m`;
    $('reflection-outcome').textContent = status.toUpperCase();
    $('reflection-input').value = '';
    showFocusStage('reflection');
  }

  function resetGate() {
    clearFocusTimer();
    state.currentSession = null;
    state.activeTaskId = null;
    state.strictMode = false;
    state.sprintTabSwitches = 0;
    state.sprintBreaches = 0;
    $('intention-input').value = '';
    $('barrier-confirm').checked = false;
    $('strict-mode-toggle').checked = false;
    $('gate-error').textContent = '';
    $('micro-breach-banner').classList.add('is-hidden');
    $('sprint-breach-banner').classList.add('is-hidden');
    $('early-complete-confirm')?.classList.add('is-hidden');
    showFocusStage('gate');
  }

  // --- View 2: FocusTube Study Workspace ---
  function startStudyClock() {
    if (state.studyClockInterval) return;
    state.studyClockRunning = true;
    $('clock-toggle-btn').textContent = 'Pause Clock';
    state.studyClockInterval = setInterval(() => {
      if (!state.studyClockRunning) return;
      state.studyClockSec += 1;
      syncStudyClockUI();
    }, 1000);
  }

  function pauseStudyClock() {
    state.studyClockRunning = false;
    $('clock-toggle-btn').textContent = 'Start Clock';
  }

  function syncStudyClockUI() {
    $('study-clock-display').textContent = formatSec(state.studyClockSec);
    if (state.lockedTimestampSec === null) {
      $('note-active-ts').textContent = `@ ${formatSec(state.studyClockSec)}`;
    }
  }

  function seekStreamTo(sec) {
    const targetSec = Math.max(0, Math.floor(sec));
    state.studyClockSec = targetSec;
    syncStudyClockUI();

    const iframe = $('yt-iframe');
    if (iframe && !iframe.classList.contains('is-hidden') && iframe.contentWindow) {
      iframe.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: 'seekTo', args: [targetSec, true] }),
        '*'
      );
    }
  }

  async function fetchYouTubeOEmbed(videoId) {
    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(endpoint, { signal: controller.signal });
      if (!res.ok) return null;
      const data = await res.json();
      return {
        title: typeof data.title === 'string' ? data.title.trim() : '',
        author: typeof data.author_name === 'string' ? data.author_name.trim() : ''
      };
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function showYtError(msg) {
    const el = $('yt-error');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove('is-hidden');
    } else {
      el.textContent = '';
      el.classList.add('is-hidden');
    }
  }

  async function loadFocusTubeStream(rawUrlOrId, customTitle = '', customAuthor = '', options = {}) {
    const id = extractYouTubeId(rawUrlOrId);
    if (!id) {
      const errMsg = 'Enter a valid YouTube URL (youtube.com / youtu.be) or 11-character Video ID.';
      showYtError(errMsg);
      showToast(errMsg);
      return;
    }

    showYtError('');
    const isNewVideo = id !== state.videoId;
    const explicitTitle = customTitle.trim();
    state.videoId = id;
    state.videoTitle = explicitTitle || `Study Stream (${id})`;
    state.videoAuthor = customAuthor.trim();
    state.autoFilledTitleVideoId = options.manualTitle ? '' : id;

    $('yt-url-input').value = rawUrlOrId;
    $('yt-title-input').value = explicitTitle ? state.videoTitle : '';
    $('active-video-title').textContent = state.videoTitle;
    $('active-video-author').textContent = state.videoAuthor ? `by ${state.videoAuthor}` : '';
    $('active-video-id').textContent = id;

    if (isNewVideo && $('coach-output')) {
      $('coach-meta-badge').textContent = 'OFFLINE-READY (<120ms)';
      $('coach-output').innerHTML = `
        <div class="coach-empty">
          Capture one or more timestamped notes above, then click <strong>Generate Study Pack</strong> to synthesize takeaways, a clickable concept map, and an active-recall quiz.
        </div>
      `;
    }

    const originParam = encodeURIComponent(window.location.origin);
    const src = `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&iv_load_policy=3&enablejsapi=1&origin=${originParam}`;
    const iframe = $('yt-iframe');
    iframe.src = src;
    iframe.classList.remove('is-hidden');
    $('player-empty-state').classList.add('is-hidden');

    const fbBar = $('yt-fallback-bar');
    const fbLink = $('yt-open-youtube');
    if (fbBar && fbLink) {
      fbLink.href = `https://www.youtube.com/watch?v=${id}`;
      $('yt-fallback-msg').textContent = 'Video restricted or won\'t embed?';
      fbBar.classList.remove('is-errored', 'is-hidden');
    }

    state.studyClockSec = 0;
    state.lockedTimestampSec = null;
    syncStudyClockUI();
    startStudyClock();

    await refreshVideoNotes();

    if (!options.manualTitle) {
      const meta = await fetchYouTubeOEmbed(id);
      if (meta && state.videoId === id) {
        if (meta.title) {
          state.videoTitle = meta.title;
          state.autoFilledTitleVideoId = id;
          $('yt-title-input').value = meta.title;
          $('active-video-title').textContent = meta.title;
        }
        if (meta.author) {
          state.videoAuthor = meta.author;
          $('active-video-author').textContent = `by ${meta.author}`;
        }
      }
    }

    showToast(`Loaded clean stream: ${state.videoTitle}`);
  }

  async function refreshStudyQueue() {
    try {
      const data = await api('/api/queue');
      state.studyQueue = data.queue || [];
      renderStudyQueue();
    } catch (_) {
      // ignore initial offline failure
    }
  }

  function renderStudyQueue() {
    const container = $('study-queue-list');
    if (!container) return;
    if (!state.studyQueue.length) {
      container.innerHTML = `<div class="empty-notes-state">Queue is empty. Paste a YouTube URL above and click + Queue to line up lectures.</div>`;
      return;
    }

    container.innerHTML = state.studyQueue
      .map((item) => {
        const sub = item.author_name
          ? `${escapeHtml(item.author_name)} · ${escapeHtml(item.video_id)}`
          : escapeHtml(item.video_id);
        return `
          <div class="queue-item ${item.completed ? 'is-completed' : ''}">
            <div class="queue-item-left">
              <input
                type="checkbox"
                class="queue-check"
                data-queue-toggle="${item.id}"
                ${item.completed ? 'checked' : ''}
                aria-label="Mark ${escapeHtml(item.video_title)} completed"
              />
              <div class="queue-meta">
                <div class="queue-title">${escapeHtml(item.video_title)}</div>
                <div class="queue-sub mono">${sub}</div>
              </div>
            </div>
            <div class="queue-item-actions">
              <button
                type="button"
                class="btn-ghost btn-sm"
                data-open-video="${escapeHtml(item.video_id)}"
                data-open-title="${escapeHtml(item.video_title)}"
                data-open-author="${escapeHtml(item.author_name || '')}"
              >Load</button>
              <button
                type="button"
                class="btn-danger-ghost btn-sm"
                data-queue-delete="${item.id}"
                title="Remove from queue"
              >&times;</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function addCurrentInputToQueue() {
    const rawInput = $('yt-url-input').value.trim();
    const fallbackId = state.videoId || '';
    const id = extractYouTubeId(rawInput) || fallbackId;
    if (!id) {
      showToast('Paste a YouTube URL/ID or load a stream first.');
      return;
    }

    let title = $('yt-title-input').value.trim() || (id === state.videoId ? state.videoTitle : '');
    let author = id === state.videoId ? state.videoAuthor : '';
    if (!title || title === `Study Stream (${id})`) {
      const meta = await fetchYouTubeOEmbed(id);
      if (meta) {
        if (meta.title) {
          title = meta.title;
          $('yt-title-input').value = title;
        }
        if (meta.author) author = meta.author;
      }
    }

    const canonicalUrl = /^https?:\/\//i.test(rawInput)
      ? rawInput
      : `https://www.youtube.com/watch?v=${id}`;

    try {
      await api('/api/queue', {
        method: 'POST',
        body: JSON.stringify({
          video_id: id,
          video_title: title || `Study Stream (${id})`,
          author_name: author || '',
          url: canonicalUrl
        })
      });
      await refreshStudyQueue();
      showToast(`Queued: ${title || id}`);
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderTopicLauncher(query = '') {
    const container = $('topic-results');
    if (!container) return;
    const q = query.trim().toLowerCase();

    const maybeId = extractYouTubeId(query);
    if (maybeId && q.length >= 11) {
      container.innerHTML = `
        <div class="topic-card">
          <div class="topic-card-meta">
            <span class="topic-card-title">Detected Stream ID: ${escapeHtml(maybeId)}</span>
            <span class="topic-card-sub">READY TO ISOLATE</span>
          </div>
          <button type="button" class="btn-primary btn-sm" data-open-video="${escapeHtml(maybeId)}">Load</button>
          <button type="button" class="btn-ghost btn-sm" data-queue-preset="${escapeHtml(maybeId)}" data-queue-title="Study Stream (${escapeHtml(maybeId)})" data-queue-author="">+ Queue</button>
        </div>
      `;
      return;
    }

    const matches = q
      ? CURATED_LECTURES.filter((item) =>
          `${item.title} ${item.author} ${item.tags}`.toLowerCase().includes(q)
        )
      : CURATED_LECTURES;

    const cardsHtml = matches
      .map(
        (item) => `
        <div class="topic-card">
          <div class="topic-card-meta">
            <span class="topic-card-title">${escapeHtml(item.title)}</span>
            <span class="topic-card-sub">${escapeHtml(item.author)} · ${escapeHtml(item.video_id)}</span>
          </div>
          <button type="button" class="btn-ghost btn-sm" data-open-video="${escapeHtml(item.video_id)}" data-open-title="${escapeHtml(item.title)}" data-open-author="${escapeHtml(item.author)}">Load</button>
          <button type="button" class="btn-ghost btn-sm" data-queue-preset="${escapeHtml(item.video_id)}" data-queue-title="${escapeHtml(item.title)}" data-queue-author="${escapeHtml(item.author)}">+</button>
        </div>`
      )
      .join('');

    const fallbackLink = q
      ? `<a class="topic-external-link" href="https://www.youtube.com/results?search_query=${encodeURIComponent(query.trim())}" target="_blank" rel="noopener noreferrer">Lookup "${escapeHtml(query.trim())}" &amp; paste URL back</a>`
      : '';

    container.innerHTML = cardsHtml + fallbackLink;
  }

  async function refreshVideoNotes() {
    if (!state.videoId) return;
    const data = await api(`/api/notes?video_id=${encodeURIComponent(state.videoId)}`);
    state.notesForVideo = data.notes || [];
    if (state.notesForVideo.length > 0 && !$('yt-title-input').value.trim() && !state.autoFilledTitleVideoId) {
      state.videoTitle = state.notesForVideo[0].video_title;
      $('active-video-title').textContent = state.videoTitle;
    }
    renderVideoNotesTimeline();
  }

  function renderVideoNotesTimeline() {
    const container = $('notes-timeline');
    if (!state.notesForVideo.length) {
      container.innerHTML = `<div class="empty-notes-state">No notes yet for <code>${escapeHtml(state.videoId || 'stream')}</code>. Capture your first timestamped anchor above.</div>`;
      return;
    }

    container.innerHTML = state.notesForVideo
      .map((note) => {
        const tsLabel = formatSec(note.timestamp_sec);
        const created = new Date(note.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        return `
          <article class="note-item">
            <div class="note-item-head">
              <button type="button" class="ts-jump-btn" data-seek-sec="${note.timestamp_sec}" title="Jump to ${tsLabel}">
                @ ${tsLabel}
              </button>
              <div class="note-item-meta-actions">
                <span class="note-time-meta mono">${escapeHtml(created)}</span>
                <button type="button" class="btn-danger-ghost btn-sm" data-note-delete="${note.id}" title="Delete note">&times;</button>
              </div>
            </div>
            <div class="note-body">${renderSafeMarkdown(note.note_text)}</div>
          </article>
        `;
      })
      .join('');
  }

  function formatNotesAsMarkdown(videoTitle, videoId, notes) {
    const lines = [
      `# ${videoTitle || `Study Stream (${videoId})`}`,
      `- Video ID: \`${videoId}\``,
      `- Exported: ${new Date().toISOString()}`,
      '',
      '## Timestamped Notes',
      ''
    ];
    for (const n of notes) {
      lines.push(`- **[${formatSec(n.timestamp_sec)}]** ${n.note_text.replace(/\n+/g, '  \n  ')}`);
    }
    return lines.join('\n');
  }

  function downloadMarkdownFile(filename, content) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const GEMINI_KEY_STORAGE = 'doshe_v1_gemini_key';

  function getStoredGeminiKey() {
    try {
      return String(window.localStorage?.getItem(GEMINI_KEY_STORAGE) || '').trim();
    } catch (_) {
      return '';
    }
  }

  function setStoredGeminiKey(val) {
    const clean = String(val || '').trim();
    try {
      if (clean) window.localStorage?.setItem(GEMINI_KEY_STORAGE, clean);
      else window.localStorage?.removeItem(GEMINI_KEY_STORAGE);
    } catch (_) {
      // ignore
    }
    syncCoachModeBadge(clean ? 'key_ready' : 'offline');
  }

  function syncCoachModeBadge(providerState = 'offline') {
    const pill = $('coach-mode-pill');
    const keyBtn = $('coach-key-btn');
    const hasKey = Boolean(getStoredGeminiKey());
    if (keyBtn) {
      keyBtn.textContent = hasKey ? 'API Key (Saved)' : 'API Key';
      keyBtn.classList.toggle('is-active', hasKey);
    }
    if (!pill) return;
    const isLive = providerState === 'gemini' || (providerState === 'key_ready' && hasKey);
    pill.textContent = isLive ? 'LIVE AI' : 'OFFLINE MODE';
    pill.classList.toggle('accent', isLive);
  }

  async function callBrowserGeminiCoach(apiKey, body) {
    const start = performance.now();
    const rawMode = String(body.mode || 'study_pack').trim();
    const mode = rawMode === 'pack' ? 'study_pack' : rawMode;
    const videoTitle = body.videoTitle || 'Study Session';
    const notesText = (body.notes || [])
      .slice(0, 40)
      .map((n) => `[${formatSec(n.timestamp_sec)}] ${String(n.note_text || '').trim()}`)
      .join('\n');
    const promptParts = [
      'You are the DOSHE AI Study Coach. Generate a high-precision, grounded study pack.',
      `Video Title: ${videoTitle}`,
      body.intention ? `User Intention: ${body.intention}` : '',
      notesText ? `Timestamped Notes:\n${notesText}` : '',
      body.transcript ? `Transcript / Syllabus Context:\n${String(body.transcript).slice(0, 12000)}` : '',
      `Requested Mode: ${mode}.`,
      `Return ONLY valid JSON matching these exact top-level keys:\n` +
        `{\n` +
        `  "summary": "Concise 2-3 sentence synthesis grounded in the provided context.",\n` +
        `  "takeaways": ["3-5 crisp bullet takeaways"],\n` +
        `  "conceptMap": [{ "term": "Concept name", "context": "Short explanation", "timestampLabel": "00:00" }],\n` +
        `  "studyPlan": ["3-4 concrete actionable revision steps"],\n` +
        `  "quiz": [{ "question": "Specific question", "options": ["Choice A", "Choice B", "Choice C", "Choice D"], "correctIndex": 0, "explanation": "Why this is right" }],\n` +
        `  "flashcards": [{ "front": "Active recall prompt", "back": "Concise answer" }]\n` +
        `}\n` +
        `Include 4-5 realistic MCQs (zero generic boilerplate) and 4-6 flashcards.`
    ].filter(Boolean);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: promptParts.join('\n\n') }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: 'application/json'
          }
        })
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const errDetail = errBody?.error?.message || errBody?.message || '';
        const notice = res.status === 429
          ? `Gemini rate limit (429)${errDetail ? `: ${errDetail}` : ''} — switched to Offline Coach.`
          : errDetail
            ? `Gemini API error (${res.status}): ${errDetail} — using Offline Coach.`
            : `Gemini API error (${res.status}) — using Offline Coach.`;
        return { ...localApiStore.request('/api/coach', { method: 'POST', body: JSON.stringify(body) }), notice };
      }

      const rawJson = await res.json();
      const rawText = String(rawJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(rawText || '{}');
      const takeaways = Array.isArray(parsed.takeaways) ? parsed.takeaways.slice(0, 6).map(String) : [];
      const studyPlan = Array.isArray(parsed.studyPlan) ? parsed.studyPlan.slice(0, 5).map(String) : [];
      const conceptMap = Array.isArray(parsed.conceptMap)
        ? parsed.conceptMap.slice(0, 8).map((c) => ({
            term: String(c?.term || 'Concept'),
            context: String(c?.context || ''),
            timestamp_label: String(c?.timestampLabel || '00:00'),
            timestamp_sec: 0
          }))
        : [];
      const quiz = Array.isArray(parsed.quiz)
        ? parsed.quiz
            .filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
            .slice(0, 5)
            .map((q, idx) => {
              const opts = q.options.slice(0, 4).map(String);
              while (opts.length < 4) opts.push('None of the above');
              const cIdx = Math.max(0, Math.min(3, Number.parseInt(q.correctIndex, 10) || 0));
              return {
                id: `gq-${idx + 1}`,
                question: String(q.question),
                prompt: String(q.question),
                options: opts,
                correctIndex: cIdx,
                answer_index: cIdx,
                explanation: String(q.explanation || 'Review the concept brief above.'),
                timestamp_sec: 0,
                timestamp_label: 'AI'
              };
            })
        : [];
      const flashcards = Array.isArray(parsed.flashcards)
        ? parsed.flashcards
            .filter((f) => f && f.front && f.back)
            .slice(0, 6)
            .map((f, idx) => ({ id: `gfc-${idx + 1}`, front: String(f.front), back: String(f.back) }))
        : [];

      const summaryObj = {
        headline: `${videoTitle} — Gemini Synthesis`,
        executive_brief: String(parsed.summary || ''),
        key_takeaways: takeaways,
        takeaways,
        concept_map: conceptMap,
        conceptMap,
        action_items: studyPlan,
        studyPlan
      };

      return {
        api_version: 'v1',
        engine: 'gemini-3.5-flash-lite',
        ai_provider: 'gemini',
        fallback_used: false,
        latency_ms: Math.max(1, Math.round(performance.now() - start)),
        mode,
        summary: mode === 'summary' || mode === 'plan' || mode === 'study_pack' ? summaryObj : null,
        studyPlan: mode === 'summary' || mode === 'plan' || mode === 'study_pack' ? studyPlan : [],
        quiz: mode === 'quiz' || mode === 'study_pack' ? quiz : [],
        flashcards: mode === 'flashcards' || mode === 'study_pack' ? flashcards : []
      };
    } catch (_) {
      return {
        ...localApiStore.request('/api/coach', { method: 'POST', body: JSON.stringify(body) }),
        notice: 'Gemini unreachable right now — switched to Offline Coach.'
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function setCoachButtonsBusy(busy) {
    state.coachRunning = busy;
    document.querySelectorAll('[data-coach-mode]').forEach((btn) => {
      btn.disabled = busy;
    });
  }

  function updateQuizScoreUI() {
    const scoreEl = $('quiz-score-badge');
    if (!scoreEl) return;
    const vals = Object.values(state.coachQuizAnswered);
    const correct = vals.filter(Boolean).length;
    scoreEl.textContent = `Score: ${correct} / ${state.coachQuizTotal}`;
  }

  function renderFlashcardView() {
    const cardBtn = $('fc-card');
    const counterEl = $('fc-counter');
    if (!cardBtn || !state.coachFlashcards.length) return;
    const idx = Math.max(0, Math.min(state.coachFlashcards.length - 1, state.coachFlashcardIdx));
    state.coachFlashcardIdx = idx;
    const item = state.coachFlashcards[idx];
    const sideLabel = $('fc-side-label');
    const bodyEl = $('fc-body');
    const flipped = Boolean(state.coachFlashcardFlipped);

    cardBtn.classList.toggle('is-flipped', flipped);
    if (sideLabel) sideLabel.textContent = flipped ? 'BACK // ANSWER' : 'FRONT // QUESTION';
    if (bodyEl) bodyEl.textContent = flipped ? item.back : item.front;
    if (counterEl) counterEl.textContent = `${idx + 1} / ${state.coachFlashcards.length}`;
  }

  async function runCoach(mode = 'study_pack') {
    if (state.coachRunning) return;
    const output = $('coach-output');
    const transcript = $('coach-transcript-input')?.value.trim() || '';
    if (!state.videoId && state.notesForVideo.length === 0 && !transcript) {
      showToast('Load a stream, add notes, or paste transcript context first.');
      return;
    }

    setCoachButtonsBusy(true);
    output.innerHTML = `<div class="coach-empty mono">Synthesizing with AI...</div>`;

    const requestBody = {
      mode,
      videoId: state.videoId,
      videoTitle: state.videoTitle,
      video_id: state.videoId,
      video_title: state.videoTitle,
      notes: state.notesForVideo.map((n) => ({
        timestamp_sec: n.timestamp_sec,
        note_text: n.note_text
      })),
      transcript,
      intention: state.currentSession?.intention || ''
    };

    try {
      const userKey = getStoredGeminiKey();
      let payload = null;

      // Always try live /api/coach first (supports Cloudflare Pages Functions even when CRUD APIs use localStorage)
      try {
        const res = await fetch('/api/coach', {
          method: 'POST',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            ...(userKey ? { 'x-gemini-api-key': userKey } : {})
          },
          body: JSON.stringify(requestBody)
        });
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const parsed = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(parsed.error?.message || parsed.error || `Request failed (${res.status})`);
          }
          payload = parsed;
        }
      } catch (networkOrApiErr) {
        if (networkOrApiErr && !String(networkOrApiErr.message || '').includes('fetch')) {
          // Real API validation error should still surface cleanly
          if (/mode must be|Provide notes/i.test(networkOrApiErr.message || '')) {
            throw networkOrApiErr;
          }
        }
      }

      if (!payload) {
        payload = userKey
          ? await callBrowserGeminiCoach(userKey, requestBody)
          : localApiStore.request('/api/coach', { method: 'POST', body: JSON.stringify(requestBody) });
      }

      const provider = payload.ai_provider === 'gemini' ? 'gemini' : 'offline';
      syncCoachModeBadge(provider);
      $('coach-meta-badge').textContent = `${(payload.api_version || 'v1').toUpperCase()} · ${payload.latency_ms}ms · ${payload.engine}`;
      renderCoachOutput(payload);
    } catch (err) {
      output.innerHTML = `<div class="coach-empty hint-text">${escapeHtml(err.message)}</div>`;
    } finally {
      setCoachButtonsBusy(false);
    }
  }

  function renderCoachOutput(data) {
    const blocks = [];

    if (data.summary) {
      const s = data.summary;
      const takeaways = s.key_takeaways || s.takeaways || [];
      const takeawaysHtml = takeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join('');
      const conceptMap = s.concept_map || s.conceptMap || [];
      const conceptHtml = conceptMap
        .map(
          (c) => `
          <div class="concept-row">
            <button type="button" class="ts-jump-btn" data-seek-sec="${Number(c.timestamp_sec) || 0}">${escapeHtml(c.timestamp_label || '00:00')}</button>
            <div><strong>${escapeHtml(c.term)}</strong> — ${escapeHtml(c.context)}</div>
          </div>`
        )
        .join('');
      const planItems = s.action_items || s.studyPlan || data.studyPlan || [];
      const actionsHtml = planItems.map((a) => `<li>${escapeHtml(a)}</li>`).join('');

      blocks.push(`
        <div class="coach-block">
          <h3>// SYNTHESIS BRIEF</h3>
          <p><strong>${escapeHtml(s.headline)}</strong></p>
          <p>${escapeHtml(s.executive_brief)}</p>
          <h3>// KEY TAKEAWAYS</h3>
          <ul class="coach-list">${takeawaysHtml}</ul>
        </div>
        <div class="coach-block">
          <h3>// CONCEPT MAP</h3>
          <div class="concept-chip-list">${conceptHtml}</div>
          <h3 style="margin-top:14px;">// STUDY PLAN</h3>
          <ul class="coach-list">${actionsHtml}</ul>
        </div>
      `);
    }

    if (data.quiz && data.quiz.length > 0) {
      state.coachQuizAnswered = {};
      state.coachQuizTotal = data.quiz.length;

      const quizHtml = data.quiz
        .map((q) => {
          const answerIdx = Number.isInteger(q.correctIndex) ? q.correctIndex : Number(q.answer_index) || 0;
          const promptText = q.question || q.prompt || '';
          const opts = (q.options || [])
            .map(
              (opt, idx) => `
              <button
                type="button"
                class="quiz-opt-btn"
                data-quiz-id="${escapeHtml(q.id)}"
                data-opt-idx="${idx}"
                data-answer-idx="${answerIdx}"
              >${escapeHtml(opt)}</button>`
            )
            .join('');
          return `
            <div class="quiz-card" id="quiz-card-${escapeHtml(q.id)}">
              <div class="quiz-prompt">
                <button type="button" class="ts-jump-btn" data-seek-sec="${Number(q.timestamp_sec) || 0}">${escapeHtml(q.timestamp_label || 'Q')}</button>
                ${escapeHtml(promptText)}
              </div>
              <div class="quiz-options">${opts}</div>
              <div class="quiz-explanation is-hidden" id="quiz-exp-${escapeHtml(q.id)}">${escapeHtml(q.explanation)}</div>
            </div>
          `;
        })
        .join('');

      blocks.push(`
        <div class="coach-block">
          <div class="quiz-head-bar">
            <h3 style="margin:0;">// ACTIVE RECALL QUIZ</h3>
            <div class="quiz-head-actions">
              <span class="mono-pill accent" id="quiz-score-badge">Score: 0 / ${data.quiz.length}</span>
              <button type="button" class="btn-ghost btn-sm" id="quiz-reset-btn">Reset Quiz</button>
            </div>
          </div>
          ${quizHtml}
        </div>
      `);
    }

    if (data.flashcards && data.flashcards.length > 0) {
      state.coachFlashcards = data.flashcards;
      state.coachFlashcardIdx = 0;
      state.coachFlashcardFlipped = false;
      const first = data.flashcards[0];

      blocks.push(`
        <div class="coach-block">
          <div class="quiz-head-bar">
            <h3 style="margin:0;">// ACTIVE RECALL FLASHCARDS</h3>
            <span class="mono-pill" id="fc-counter">1 / ${data.flashcards.length}</span>
          </div>
          <div class="flashcard-deck">
            <button type="button" class="flashcard-card" id="fc-card">
              <span class="flashcard-side-label mono" id="fc-side-label">FRONT // QUESTION</span>
              <div class="flashcard-body" id="fc-body">${escapeHtml(first.front)}</div>
              <span class="flashcard-hint mono">Click card to flip Front &harr; Back</span>
            </button>
            <div class="flashcard-controls">
              <button type="button" class="btn-ghost btn-sm" id="fc-prev-btn">&larr; Prev</button>
              <button type="button" class="btn-ghost btn-sm" id="fc-flip-btn">Flip Card</button>
              <button type="button" class="btn-primary btn-sm" id="fc-next-btn">Next &rarr;</button>
            </div>
          </div>
        </div>
      `);
    }

    const noticeHtml = data.notice
      ? `<div class="coach-notice mono">${escapeHtml(data.notice)}</div>`
      : '';

    $('coach-output').innerHTML = `${noticeHtml}<div class="coach-grid">${blocks.join('')}</div>`;
  }

  // --- View 3: Telemetry & Session History ---
  async function loadTelemetryAndVault() {
    try {
      const [sessRes, notesRes] = await Promise.all([
        api('/api/sessions?limit=60'),
        api('/api/notes')
      ]);

      state.sessions = sessRes.sessions || [];
      state.telemetry = sessRes.telemetry || null;
      state.allNotes = notesRes.notes || [];

      renderTelemetryMetrics();
      renderSessionsList();
      renderVaultNotes();
      renderRecentStreamPills();
    } catch (err) {
      showToast(`Telemetry load failed: ${err.message}`);
    }
  }

  function renderTelemetryMetrics() {
    const t = state.telemetry;
    if (!t) return;

    $('metric-total-minutes').textContent = `${t.total_deep_focus_minutes}m`;
    $('metric-total-hours').textContent = `${(t.total_deep_focus_minutes / 60).toFixed(1)} hrs logged`;
    $('metric-completion-rate').textContent = `${t.intent_completion_rate}%`;
    $('metric-completion-bar').style.width = `${t.intent_completion_rate}%`;
    $('metric-completion-ratio').textContent = `${t.completed_sessions} completed / ${t.abandoned_sessions} abandoned`;

    const integrity = t.focus_integrity_pct ?? 100;
    const switches = t.total_tab_switches ?? 0;
    const breaches = t.total_breaches ?? 0;
    $('metric-focus-integrity').textContent = `${integrity}%`;
    $('metric-integrity-bar').style.width = `${integrity}%`;
    $('metric-integrity-sub').textContent = `${switches} off-tab · ${breaches} strict breach${breaches === 1 ? '' : 'es'}`;

    const resisted = t.urges_resisted ?? 0;
    const totalUrges = t.total_urges ?? 0;
    $('metric-urges-resisted').textContent = `${resisted}`;
    $('metric-urges-sub').textContent = `${totalUrges} impulse shield${totalUrges === 1 ? '' : 's'} triggered`;

    $('metric-total-notes').textContent = `${t.total_notes}`;
    $('metric-total-sessions').textContent = `${t.total_sessions} sessions · ${t.total_videos} streams`;

    // 7-day cadence chart
    const byDay = new Map((t.daily_cadence || []).map((d) => [d.day, d.minutes]));
    const days = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const d = new Date(Date.now() - offset * 86400000);
      const key = d.toISOString().slice(0, 10);
      days.push({ key, label: key.slice(5), minutes: byDay.get(key) || 0 });
    }
    const maxMin = Math.max(15, ...days.map((d) => d.minutes));
    $('cadence-chart').innerHTML = days
      .map((d) => {
        const pct = Math.max(4, Math.round((d.minutes / maxMin) * 100));
        return `
          <div class="cadence-col" title="${d.key}: ${d.minutes}m">
            <div class="cadence-bar" style="height:${pct}%"></div>
            <span class="cadence-day">${d.label}</span>
          </div>
        `;
      })
      .join('');
  }

  function renderSessionsList() {
    const list = $('sessions-list');
    const filtered = state.sessionFilter === 'all'
      ? state.sessions
      : state.sessions.filter((s) => s.status === state.sessionFilter);

    if (!filtered.length) {
      list.innerHTML = `<div class="empty-notes-state">No focus sessions recorded for this filter.</div>`;
      return;
    }

    list.innerHTML = filtered
      .map((s) => {
        const pillClass = s.status === 'completed' ? 'accent' : s.status === 'abandoned' ? 'danger' : '';
        const when = new Date(s.created_at).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });
        return `
          <article class="session-row">
            <div class="session-row-top">
              <span class="session-intention">${escapeHtml(s.intention)}</span>
              <div style="display:flex;gap:6px;align-items:center;">
                ${s.breaches > 0 ? `<span class="mono-pill danger">BREACH ×${s.breaches}</span>` : ''}
                <span class="mono-pill ${pillClass}">${escapeHtml(s.status.toUpperCase())}</span>
              </div>
            </div>
            <div class="session-meta mono">
              <span>ACTUAL: ${s.actual_minutes}m / ${s.target_minutes}m</span>
              <span>OFF-TAB: ${s.tab_switches ?? 0}</span>
              ${s.strict_mode ? '<span>STRICT LOCK</span>' : ''}
              <span>${escapeHtml(when)}</span>
            </div>
            ${s.reflection ? `<div class="session-reflection">${escapeHtml(s.reflection)}</div>` : ''}
          </article>
        `;
      })
      .join('');
  }

  function groupNotesByVideo(notes) {
    const map = new Map();
    for (const n of notes) {
      if (!map.has(n.video_id)) {
        map.set(n.video_id, { video_id: n.video_id, video_title: n.video_title, notes: [] });
      }
      map.get(n.video_id).notes.push(n);
    }
    for (const group of map.values()) {
      group.notes.sort((a, b) => a.timestamp_sec - b.timestamp_sec);
    }
    return [...map.values()];
  }

  function renderVaultNotes() {
    const container = $('vault-notes-list');
    const groups = groupNotesByVideo(state.allNotes);
    if (!groups.length) {
      container.innerHTML = `<div class="empty-notes-state">No FocusTube study notes captured yet.</div>`;
      return;
    }

    container.innerHTML = groups
      .map((g) => {
        const previews = g.notes
          .map(
            (n) => `
            <div class="vault-note-preview">
              <span class="vault-note-text"><span class="mono">[${formatSec(n.timestamp_sec)}]</span> ${escapeHtml(n.note_text.slice(0, 100))}</span>
              <button type="button" class="btn-danger-ghost btn-sm" data-note-delete="${n.id}" title="Delete note">&times;</button>
            </div>`
          )
          .join('');
        return `
          <article class="vault-video-group">
            <div class="vault-group-head">
              <div>
                <strong>${escapeHtml(g.video_title)}</strong>
                <div class="mono note-time-meta">${escapeHtml(g.video_id)} · ${g.notes.length} notes</div>
              </div>
              <div class="vault-group-actions">
                <button type="button" class="btn-ghost btn-sm" data-open-video="${escapeHtml(g.video_id)}" data-open-title="${escapeHtml(g.video_title)}">Open</button>
                <button type="button" class="btn-ghost btn-sm" data-export-video="${escapeHtml(g.video_id)}">.md</button>
              </div>
            </div>
            ${previews}
          </article>
        `;
      })
      .join('');
  }

  function renderRecentStreamPills() {
    const bar = $('recent-streams-bar');
    const groups = groupNotesByVideo(state.allNotes).slice(0, 4);
    if (!groups.length) {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = `<span class="mono note-time-meta">SAVED STREAMS:</span>` +
      groups
        .map(
          (g) => `<button type="button" class="chip-btn" data-open-video="${escapeHtml(g.video_id)}" data-open-title="${escapeHtml(g.video_title)}">${escapeHtml(g.video_title.slice(0, 28))} (${g.notes.length})</button>`
        )
        .join('');
  }

  // --- Ctrl+K Command Palette ---
  function getPaletteCommands(query) {
    const base = [
      { id: 'view-focus', label: 'Go to [01] Focus Gate', category: 'VIEW', run: () => switchView('focus') },
      { id: 'view-focustube', label: 'Go to [02] FocusTube Study Workspace', category: 'VIEW', run: () => switchView('focustube') },
      { id: 'view-telemetry', label: 'Go to [03] Telemetry & History', category: 'VIEW', run: () => switchView('telemetry') },
      { id: 'view-studydeck', label: 'Go to [04] Study Deck (Reader & Pinned Sites)', category: 'VIEW', run: () => switchView('studydeck') },
      { id: 'urge-shield', label: 'Trigger Urge Shield (15s Anti-Doomscroll Cooldown)', category: 'SHIELD', run: () => openUrgeShield() },
      { id: 'spotify-drawer', label: 'Toggle Spotify Focus Embed Drawer', category: 'AUDIO', run: () => toggleSpotifyDrawer() },
      { id: 'audio-brown', label: 'Acoustic Shield: Brown Noise', category: 'AUDIO', run: () => audioEngine.setMode('brown') },
      { id: 'audio-pink', label: 'Acoustic Shield: Pink Noise', category: 'AUDIO', run: () => audioEngine.setMode('pink') },
      { id: 'audio-rain', label: 'Acoustic Shield: Rain & Droplets', category: 'AUDIO', run: () => audioEngine.setMode('rain') },
      { id: 'audio-cafe', label: 'Acoustic Shield: Warm Café Murmur', category: 'AUDIO', run: () => audioEngine.setMode('cafe') },
      { id: 'audio-hall', label: 'Acoustic Shield: Exam Hall + 60 BPM Pulse', category: 'AUDIO', run: () => audioEngine.setMode('hall') },
      { id: 'audio-gamma', label: 'Acoustic Shield: 40Hz Gamma Binaural', category: 'AUDIO', run: () => audioEngine.setMode('gamma') },
      { id: 'audio-drone', label: 'Acoustic Shield: Synth Drone (110Hz/165Hz)', category: 'AUDIO', run: () => audioEngine.setMode('drone') },
      { id: 'audio-calm852', label: 'Acoustic Shield: 852 Hz Calm Tone', category: 'AUDIO', run: () => audioEngine.setMode('calm852') },
      { id: 'audio-off', label: 'Acoustic Shield: Silence', category: 'AUDIO', run: () => audioEngine.setMode('off') },
      { id: 'canvas-aurora', label: 'Ambient Canvas: Breathing Aurora', category: 'VISUAL', run: () => ambientCanvas.setTheme('aurora') },
      { id: 'canvas-rain', label: 'Ambient Canvas: Rain Matrix', category: 'VISUAL', run: () => ambientCanvas.setTheme('rain') },
      { id: 'canvas-orbit', label: 'Ambient Canvas: Deep Orbit', category: 'VISUAL', run: () => ambientCanvas.setTheme('orbit') },
      { id: 'canvas-ribbon', label: 'Ambient Canvas: Neural Ribbon', category: 'VISUAL', run: () => ambientCanvas.setTheme('ribbon') },
      { id: 'canvas-off', label: 'Ambient Canvas: Off', category: 'VISUAL', run: () => ambientCanvas.setTheme('off') },
      { id: 'theme-obsidian', label: 'Theme: Obsidian (Default Dark HUD)', category: 'THEME', run: () => applyTheme('obsidian') },
      { id: 'theme-amber', label: 'Theme: Amber Night (Warm Low-Glare)', category: 'THEME', run: () => applyTheme('amber') },
      { id: 'theme-daylight', label: 'Theme: Daylight (Crisp Light)', category: 'THEME', run: () => applyTheme('daylight') },
      {
        id: 'coach-pack',
        label: 'Run AI Study Coach (Summary + Quiz)',
        category: 'COACH',
        run: () => {
          switchView('focustube');
          runCoach('study_pack');
        }
      },
      {
        id: 'export-all',
        label: 'Export All Study Notes as Markdown',
        category: 'VAULT',
        run: () => exportAllNotesMarkdown()
      }
    ];

    const taskCmds = state.tasks
      .filter((t) => t.status === 'todo')
      .slice(0, 8)
      .map((t) => ({
        id: `task-${t.id}`,
        label: `Focus Task: ${t.title} [${t.tag}]`,
        category: t.is_top3 ? 'TOP-3' : 'TASK',
        run: () => focusTaskById(t.id)
      }));

    const streamCmds = groupNotesByVideo(state.allNotes).map((g) => ({
      id: `stream-${g.video_id}`,
      label: `Open Stream: ${g.video_title}`,
      category: 'STREAM',
      run: () => {
        switchView('focustube');
        loadFocusTubeStream(g.video_id, g.video_title);
      }
    }));

    const all = [...base, ...taskCmds, ...streamCmds];
    const q = query.trim().toLowerCase();
    return q ? all.filter((c) => c.label.toLowerCase().includes(q) || c.category.toLowerCase().includes(q)) : all;
  }

  function openCommandPalette() {
    $('cmd-backdrop').classList.remove('is-hidden');
    const input = $('cmd-search-input');
    input.value = '';
    state.cmdSelectedIndex = 0;
    renderCommandPaletteResults();
    input.focus();
  }

  function closeCommandPalette() {
    $('cmd-backdrop').classList.add('is-hidden');
  }

  function renderCommandPaletteResults() {
    const items = getPaletteCommands($('cmd-search-input').value);
    if (state.cmdSelectedIndex >= items.length) state.cmdSelectedIndex = 0;

    const list = $('cmd-results');
    if (!items.length) {
      list.innerHTML = `<div class="empty-notes-state">No matching commands.</div>`;
      return;
    }

    list.innerHTML = items
      .map(
        (item, idx) => `
        <button type="button" class="cmd-item ${idx === state.cmdSelectedIndex ? 'is-selected' : ''}" data-cmd-idx="${idx}">
          <span>${escapeHtml(item.label)}</span>
          <span class="cmd-item-cat">${escapeHtml(item.category)}</span>
        </button>`
      )
      .join('');
  }

  function exportAllNotesMarkdown() {
    const groups = groupNotesByVideo(state.allNotes);
    if (!groups.length) {
      showToast('No study notes available to export.');
      return;
    }
    const content = groups
      .map((g) => formatNotesAsMarkdown(g.video_title, g.video_id, g.notes))
      .join('\n\n---\n\n');
    downloadMarkdownFile(`doshe-study-vault-${new Date().toISOString().slice(0, 10)}.md`, content);
    showToast('Exported all study notes (.md)');
  }

  // --- Persistent To-Do & Daily Top-3 Task Engine ---
  async function refreshTasks() {
    try {
      const data = await api('/api/tasks');
      state.tasks = data.tasks || [];
      renderTasks();
    } catch (_) {
      // ignore offline startup probe
    }
  }

  function sortTasksForDisplay(list) {
    const today = getLocalDateKey();
    const prioWeight = { high: 3, medium: 2, med: 2, low: 1 };
    return [...list].sort((a, b) => {
      const doneDiff = (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0);
      if (doneDiff !== 0) return doneDiff;
      const aDue = a.dueDate || a.due_date || '';
      const bDue = b.dueDate || b.due_date || '';
      const aOverdue = a.status === 'todo' && aDue && aDue < today ? 1 : 0;
      const bOverdue = b.status === 'todo' && bDue && bDue < today ? 1 : 0;
      if (bOverdue !== aOverdue) return bOverdue - aOverdue;
      const pDiff = (prioWeight[b.priority] || 2) - (prioWeight[a.priority] || 2);
      if (pDiff !== 0) return pDiff;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
  }

  function renderTaskRow(task) {
    const doneClass = task.status === 'done' ? 'is-done' : '';
    const topClass = task.is_top3 && task.status === 'todo' ? 'is-top3' : '';
    const starChar = task.is_top3 ? '★' : '☆';
    const isDaily = Boolean(task.isDaily ?? task.is_daily);
    const streak = Number(task.streak) || 0;
    const dueDate = task.dueDate || task.due_date || null;
    const today = getLocalDateKey();
    const isOverdue = Boolean(dueDate && dueDate < today && task.status === 'todo');
    const prio = task.priority || 'medium';
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const doneSub = subtasks.filter((s) => s.done).length;
    const isExpanded = state.expandedTaskIds.has(task.id);

    const prioBadge = prio === 'high'
      ? `<span class="task-tag-pill task-prio-pill is-high">HIGH</span>`
      : prio === 'low'
        ? `<span class="task-tag-pill task-prio-pill is-low">LOW</span>`
        : '';
    const dailyBadge = isDaily
      ? `<span class="task-daily-pill">DAILY &middot; ${streak}d</span>`
      : '';
    const dueLabel = formatDueDateLabel(dueDate);
    const dueBadge = dueDate
      ? `<span class="task-due-pill ${isOverdue ? 'is-overdue' : ''}">${isOverdue ? 'Overdue &middot; ' : 'Due '}${escapeHtml(dueLabel)}</span>`
      : '';
    const isEditing = state.editingTaskId === task.id;
    const subtaskBtnLabel = subtasks.length > 0
      ? `${isExpanded ? '&#9662;' : '&#9656;'} ${doneSub}/${subtasks.length} done`
      : '+ Steps';

    const editFormHtml = isEditing
      ? `
        <form class="task-edit-form" data-task-edit-form="${task.id}">
          <input type="text" class="hud-input task-edit-title-input" maxlength="200" value="${escapeHtml(task.title)}" required />
          <div class="task-edit-row">
            <select class="hud-input task-select task-edit-prio" aria-label="Edit priority">
              <option value="high" ${prio === 'high' ? 'selected' : ''}>High</option>
              <option value="medium" ${prio === 'medium' ? 'selected' : ''}>Med</option>
              <option value="low" ${prio === 'low' ? 'selected' : ''}>Low</option>
            </select>
            <input type="date" class="hud-input task-due-input mono task-edit-due" value="${escapeHtml(dueDate || '')}" aria-label="Edit due date" />
            <button type="submit" class="btn-primary btn-sm">Save</button>
            <button type="button" class="btn-ghost btn-sm" data-task-edit-cancel="${task.id}">Cancel</button>
          </div>
        </form>`
      : '';

    const subtasksHtml = isExpanded
      ? `
        <div class="task-subtasks-box" id="task-subtasks-${task.id}">
          ${subtasks
            .map(
              (st) => `
              <div class="subtask-row ${st.done ? 'is-done' : ''}">
                <label class="subtask-row-left">
                  <input type="checkbox" class="queue-check" data-subtask-toggle="${task.id}:${escapeHtml(st.id)}" ${st.done ? 'checked' : ''} />
                  <span class="subtask-row-title">${escapeHtml(st.title)}</span>
                </label>
                <button type="button" class="btn-danger-ghost btn-sm" data-subtask-del="${task.id}:${escapeHtml(st.id)}" title="Remove subtask">&times;</button>
              </div>`
            )
            .join('')}
          <form class="subtask-add-form" data-subtask-form="${task.id}">
            <input type="text" class="hud-input subtask-add-input" maxlength="140" placeholder="Add step &amp; press Enter..." autocomplete="off" />
            <button type="submit" class="btn-ghost btn-sm">+</button>
          </form>
        </div>`
      : '';

    return `
      <div class="task-card-wrap ${topClass} ${doneClass}">
        ${isEditing ? editFormHtml : `
        <div class="task-card-main">
          <div class="task-row-left">
            <input
              type="checkbox"
              class="queue-check"
              data-task-toggle="${task.id}"
              ${task.status === 'done' ? 'checked' : ''}
              aria-label="Mark ${escapeHtml(task.title)} done"
            />
            <button
              type="button"
              class="task-star-btn ${task.is_top3 ? 'is-starred' : ''}"
              data-task-top3="${task.id}"
              title="${task.is_top3 ? 'Unpin from Daily Top-3' : 'Pin to Daily Top-3 (max 3)'}"
            >${starChar}</button>
            <div class="task-info">
              <div class="task-title">${escapeHtml(task.title)}</div>
              <div class="task-meta mono">
                <span class="task-tag-pill">${escapeHtml(task.tag)}</span>
                ${prioBadge}
                ${dailyBadge}
                ${dueBadge}
                <span>${task.completed_sprints}/${task.est_sprints} sprints</span>
              </div>
            </div>
          </div>
          <div class="task-row-actions">
            <button
              type="button"
              class="task-subtask-toggle ${isExpanded ? 'is-open' : ''}"
              data-task-subtasks-toggle="${task.id}"
              title="Toggle checklist steps (${doneSub}/${subtasks.length})"
            >${subtaskBtnLabel}</button>
            <button type="button" class="btn-ghost btn-sm" data-task-edit="${task.id}" title="Edit task">&#9998;</button>
            ${task.status === 'todo' ? `<button type="button" class="btn-ghost btn-sm" data-task-focus="${task.id}" title="Lock into Focus Gate">Focus &#9654;</button>` : ''}
            <button type="button" class="btn-danger-ghost btn-sm" data-task-delete="${task.id}" title="Delete task">&times;</button>
          </div>
        </div>`}
        ${subtasksHtml}
      </div>
    `;
  }

  function renderTasks() {
    const top3El = $('task-top3-list');
    const backlogEl = $('task-backlog-list');
    const counterEl = $('top3-counter-pill');
    const clearDoneBtn = $('task-clear-done-btn');
    if (!top3El || !backlogEl) return;

    const activeTop3Count = state.tasks.filter((t) => t.is_top3 && t.status === 'todo').length;
    if (counterEl) counterEl.textContent = `${activeTop3Count} / 3 TOP-3`;
    if (clearDoneBtn) {
      const doneCount = state.tasks.filter((t) => t.status === 'done').length;
      clearDoneBtn.classList.toggle('is-hidden', doneCount === 0);
      clearDoneBtn.textContent = doneCount > 0 ? `Clear Done (${doneCount})` : 'Clear Done';
    }

    const visible = state.taskTagFilter === 'all'
      ? state.tasks
      : state.taskTagFilter === 'Daily'
        ? state.tasks.filter((t) => Boolean(t.isDaily ?? t.is_daily))
        : state.tasks.filter((t) => t.tag === state.taskTagFilter);

    const top3Tasks = sortTasksForDisplay(visible.filter((t) => t.is_top3 && t.status === 'todo'));
    const backlogTasks = sortTasksForDisplay(visible.filter((t) => !(t.is_top3 && t.status === 'todo')));

    top3El.innerHTML = top3Tasks.length
      ? top3Tasks.map(renderTaskRow).join('')
      : `<div class="empty-notes-state">Star up to 3 active tasks to pin Today's Top 3.</div>`;

    backlogEl.innerHTML = backlogTasks.length
      ? backlogTasks.map(renderTaskRow).join('')
      : `<div class="empty-notes-state">No backlog tasks for this filter.</div>`;
  }

  async function focusTaskById(taskId) {
    const task = state.tasks.find((t) => t.id === Number(taskId));
    if (!task) return;

    switchView('focus');
    state.activeTaskId = task.id;
    $('intention-input').value = task.title;
    $('barrier-confirm').checked = true;

    try {
      await enterMicroGate(task.title, state.selectedMinutes, $('strict-mode-toggle').checked, task.id);
    } catch (err) {
      showToast(err.message);
    }
  }

  // --- Collapsible Spotify Focus Drawer ---
  function extractSpotifyEmbedPath(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return null;
    if (/^(playlist|album|track|episode|show)\/[A-Za-z0-9]+$/.test(clean)) return clean;

    try {
      const url = new URL(clean.startsWith('http') ? clean : `https://${clean}`);
      if (!url.hostname.includes('spotify.com')) return null;
      const parts = url.pathname.split('/').filter(Boolean);
      const embedIdx = parts[0] === 'embed' ? 1 : 0;
      const type = parts[embedIdx];
      const id = parts[embedIdx + 1];
      if (['playlist', 'album', 'track', 'episode', 'show'].includes(type) && /^[A-Za-z0-9]+$/.test(id || '')) {
        return `${type}/${id}`;
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function toggleSpotifyDrawer(forceOpen = null) {
    const drawer = $('spotify-drawer');
    const btn = $('open-spotify-drawer');
    if (!drawer) return;
    const shouldOpen = forceOpen !== null ? forceOpen : drawer.classList.contains('is-hidden');
    drawer.classList.toggle('is-hidden', !shouldOpen);
    if (btn) btn.classList.toggle('is-active', shouldOpen);
  }

  function loadSpotifyEmbed(rawUrlOrPath) {
    const embedPath = extractSpotifyEmbedPath(rawUrlOrPath);
    if (!embedPath) {
      showToast('Paste a valid Spotify playlist, album, or track URL.');
      return;
    }
    const iframe = $('spotify-iframe');
    iframe.src = `https://open.spotify.com/embed/${embedPath}?utm_source=generator&theme=0`;
    iframe.classList.remove('is-hidden');
    setMusicDrawerTab('spotify');
    toggleSpotifyDrawer(true);
    showToast('Spotify Focus embed loaded.');
  }

  function setMusicDrawerTab(tab) {
    const nextTab = tab === 'ytm' ? 'ytm' : 'spotify';
    state.musicDrawerTab = nextTab;
    document.querySelectorAll('[data-music-tab]').forEach((btn) => {
      const active = btn.dataset.musicTab === nextTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if ($('music-panel-spotify')) $('music-panel-spotify').classList.toggle('is-hidden', nextTab !== 'spotify');
    if ($('music-panel-ytm')) $('music-panel-ytm').classList.toggle('is-hidden', nextTab !== 'ytm');
  }

  function extractYouTubeMusicTarget(input) {
    const raw = String(input || '').trim();
    if (!raw || /\s/.test(raw)) return null;
    const directVideoId = extractYouTubeId(raw);
    if (directVideoId && !raw.includes('list=')) {
      return { kind: 'video', videoId: directVideoId, listId: '' };
    }

    try {
      const hasProto = /^https?:\/\//i.test(raw);
      if (!hasProto && !raw.includes('.')) return null;
      const url = new URL(hasProto ? raw : `https://${raw}`);
      const host = url.hostname.toLowerCase();
      const allowed =
        host === 'youtube.com' ||
        host === 'www.youtube.com' ||
        host === 'm.youtube.com' ||
        host === 'music.youtube.com' ||
        host === 'youtube-nocookie.com' ||
        host === 'www.youtube-nocookie.com' ||
        host === 'youtu.be' ||
        host === 'www.youtu.be';
      if (!allowed) return null;

      const listId = url.searchParams.get('list') || '';
      const validList = /^[A-Za-z0-9_-]{10,}$/.test(listId) ? listId : '';
      const videoId = directVideoId || '';

      if (!videoId && validList) {
        return { kind: 'playlist', videoId: '', listId: validList };
      }
      if (videoId) {
        return { kind: 'video', videoId, listId: validList };
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function showYtmError(msg) {
    const el = $('ytm-error');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove('is-hidden');
    } else {
      el.textContent = '';
      el.classList.add('is-hidden');
    }
  }

  function loadYtmEmbed(rawUrlOrId, label = '') {
    const target = extractYouTubeMusicTarget(rawUrlOrId);
    if (!target) {
      const err = 'Paste a valid YouTube / YouTube Music song or playlist URL (or 11-char ID).';
      showYtmError(err);
      showToast(err);
      return;
    }
    showYtmError('');
    const originParam = encodeURIComponent(window.location.origin);
    const embedUrl = target.kind === 'playlist'
      ? `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(target.listId)}&rel=0&modestbranding=1&enablejsapi=1&origin=${originParam}`
      : `https://www.youtube-nocookie.com/embed/${target.videoId}?rel=0&modestbranding=1&iv_load_policy=3&enablejsapi=1${target.listId ? `&list=${encodeURIComponent(target.listId)}` : ''}&origin=${originParam}`;

    const directUrl = target.kind === 'playlist'
      ? `https://www.youtube.com/playlist?list=${encodeURIComponent(target.listId)}`
      : `https://www.youtube.com/watch?v=${target.videoId}${target.listId ? `&list=${encodeURIComponent(target.listId)}` : ''}`;

    const iframe = $('ytm-iframe');
    if (iframe) {
      iframe.src = embedUrl;
      iframe.classList.remove('is-hidden');
    }
    const ytmBar = $('ytm-fallback-bar');
    const ytmOpenLink = $('ytm-open-youtube');
    if (ytmBar && ytmOpenLink) {
      ytmOpenLink.href = directUrl;
      $('ytm-fallback-msg').textContent = `${label || target.videoId || 'Playlist'} — Playback restricted or unavailable?`;
      ytmBar.classList.remove('is-errored', 'is-hidden');
    }
    setMusicDrawerTab('ytm');
    toggleSpotifyDrawer(true);
    showToast(`Loaded YouTube Music: ${label || target.videoId || 'Playlist'}`);
  }

  async function searchYouTubeMusic(rawQuery) {
    const q = String(rawQuery || '').trim();
    const box = $('ytm-search-results');
    if (!q) {
      showYtmError('Enter a song, artist, or study stream query first.');
      return;
    }
    showYtmError('');
    if (box) {
      box.classList.remove('is-hidden');
      box.innerHTML = `<div class="ytm-empty-msg mono">Searching YouTube streams...</div>`;
    }

    try {
      const endpoint = `/api/yt-search?q=${encodeURIComponent(q)}`;
      let data = null;
      try {
        const res = await fetch(endpoint, {
          method: 'GET',
          cache: 'no-store',
          headers: { Accept: 'application/json' }
        });
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          data = await res.json().catch(() => null);
        }
      } catch (_) {
        data = null;
      }

      if (!data) {
        data = localApiStore.request(endpoint, { method: 'GET' });
      }

      const results = Array.isArray(data.results) ? data.results : [];
      if (data.configured === false || data.ok === false || !results.length) {
        const msg = data.message || data.error || (data.configured ? 'No embeddable results found for that query.' : 'YouTube search unavailable. Paste a direct URL above or pick a preset.');
        if (box) box.innerHTML = `<div class="ytm-empty-msg">${escapeHtml(msg)}</div>`;
        return;
      }
      if (box) {
        box.innerHTML = results
          .map(
            (r) => `
            <div class="ytm-result-row">
              <div class="ytm-result-meta">
                <span class="ytm-result-title">${escapeHtml(r.title)}</span>
                <span class="ytm-result-channel mono">${escapeHtml(r.channel || r.videoId)}</span>
              </div>
              <button
                type="button"
                class="btn-primary btn-sm"
                data-ytm-load-result="${escapeHtml(r.videoId)}"
                data-ytm-result-title="${escapeHtml(r.title)}"
              >Play</button>
            </div>`
          )
          .join('');
      }
    } catch (err) {
      if (box) {
        box.innerHTML = `<div class="ytm-empty-msg">${escapeHtml(err.message || 'Search unavailable right now.')}</div>`;
      }
    }
  }

  // --- Anti-Doomscroll Urge Shield (with 3-Mode Diversion) ---
  const STROOP_ITEMS = [
    { name: 'MINT', hex: '#5eead4' },
    { name: 'AMBER', hex: '#f59e0b' },
    { name: 'CYAN', hex: '#38bdf8' },
    { name: 'ROSE', hex: '#f43f5e' }
  ];

  function setUrgeDiversionMode(mode) {
    state.urgeDiversionMode = mode;
    document.querySelectorAll('[data-urge-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.urgeMode === mode);
    });
    ['breath', 'stroop', 'reset'].forEach((m) => {
      const panel = $(`urge-panel-${m}`);
      if (panel) panel.classList.toggle('is-hidden', m !== mode);
    });
    if (mode === 'stroop') nextStroopTrial();
    renderUrgeTick();
  }

  function nextStroopTrial() {
    const wordPick = STROOP_ITEMS[Math.floor(Math.random() * STROOP_ITEMS.length)];
    const inkChoices = STROOP_ITEMS.filter((c) => c.name !== wordPick.name);
    const inkPick = inkChoices[Math.floor(Math.random() * inkChoices.length)];
    state.stroopAnswer = inkPick.name;

    const wordEl = $('stroop-word');
    if (wordEl) {
      wordEl.textContent = wordPick.name;
      wordEl.style.color = inkPick.hex;
    }
    const optsEl = $('stroop-options');
    if (optsEl) {
      optsEl.innerHTML = STROOP_ITEMS.map(
        (c) => `<button type="button" class="stroop-btn" data-stroop-pick="${c.name}" style="border-bottom: 2px solid ${c.hex};">${c.name}</button>`
      ).join('');
    }
    if ($('stroop-score-label')) {
      $('stroop-score-label').textContent = `STREAK: ${state.stroopStreak} · HITS: ${state.stroopHits}`;
    }
  }

  function clearUrgeTimer() {
    if (state.urgeInterval) {
      clearInterval(state.urgeInterval);
      state.urgeInterval = null;
    }
  }

  function renderUrgeTick() {
    const rem = state.urgeRemainingSec;
    const elapsed = URGE_COOLDOWN_SECONDS - rem;
    $('urge-timer-display').textContent = `${rem}s`;

    const ring = $('urge-halo-circle');
    if (ring) {
      ring.style.strokeDasharray = `${URGE_HALO_CIRCUMFERENCE}`;
      ring.style.strokeDashoffset = `${URGE_HALO_CIRCUMFERENCE * (1 - rem / URGE_COOLDOWN_SECONDS)}`;
    }

    // Mode A: 4-7-8 Breathing Orb animation (0-4s inhale, 4-11s hold, 11-15s slow exhale)
    const orb = $('breath-orb-circle');
    const cue = $('breath-phase-cue');
    if (orb && cue) {
      if (elapsed < 4) {
        orb.style.transform = 'scale(1.38)';
        cue.textContent = `INHALE SLOWLY · ${4 - elapsed}s`;
      } else if (elapsed < 11) {
        orb.style.transform = 'scale(1.38)';
        cue.textContent = `HOLD STEADY · ${11 - elapsed}s`;
      } else if (rem > 0) {
        orb.style.transform = 'scale(0.75)';
        cue.textContent = `EXHALE & RELEASE · ${rem}s`;
      } else {
        orb.style.transform = 'scale(1.0)';
        cue.textContent = 'BREATH CYCLE COMPLETE';
      }
    }

    // Mode C: 20-20-20 Eye & Posture Reset step highlight
    const stepIdx = elapsed < 5 ? 0 : elapsed < 10 ? 1 : 2;
    document.querySelectorAll('[data-reset-step]').forEach((el) => {
      el.classList.toggle('is-active', Number(el.dataset.resetStep) === stepIdx);
    });

    const ready = rem <= 0;
    $('urge-state-label').textContent = ready ? 'CLARITY RESTORED' : 'COOLING DOWN';
    $('urge-resist-btn').disabled = !ready;
    $('urge-pivot-btn').disabled = !ready;
    $('urge-pivot-btn').textContent = ready
      ? 'Pivot to 2m Micro-Gate'
      : `Pivot to 2m Micro-Gate (${rem}s)`;
  }

  function openUrgeShield() {
    clearUrgeTimer();
    state.urgeRemainingSec = URGE_COOLDOWN_SECONDS;
    state.stroopStreak = 0;
    state.stroopHits = 0;
    $('urge-pivot-intention').value = '';
    $('urge-backdrop').classList.remove('is-hidden');
    setUrgeDiversionMode(state.urgeDiversionMode || 'breath');

    state.urgeInterval = setInterval(() => {
      state.urgeRemainingSec = Math.max(0, state.urgeRemainingSec - 1);
      renderUrgeTick();
      if (state.urgeRemainingSec <= 0) {
        clearUrgeTimer();
      }
    }, 1000);
  }

  function closeUrgeShield() {
    clearUrgeTimer();
    $('urge-backdrop').classList.add('is-hidden');
  }

  async function logUrgeAndExit(outcome) {
    const triggerSource = $('urge-source-input').value.trim() || 'Impulse Feed';
    const pivotIntention = $('urge-pivot-intention').value.trim();
    const elapsedCooldown = URGE_COOLDOWN_SECONDS - state.urgeRemainingSec;

    try {
      await api('/api/urges', {
        method: 'POST',
        body: JSON.stringify({
          trigger_source: triggerSource,
          outcome,
          cooldown_sec: elapsedCooldown,
          note: pivotIntention
        })
      });
    } catch (err) {
      showToast(`Urge log failed: ${err.message}`);
    }

    closeUrgeShield();
    loadTelemetryAndVault();

    if (outcome === 'pivoted') {
      switchView('focus');
      if (pivotIntention) {
        $('intention-input').value = pivotIntention;
        $('barrier-confirm').checked = true;
        try {
          await enterMicroGate(pivotIntention, state.selectedMinutes);
          return;
        } catch (err) {
          showToast(err.message);
        }
      } else {
        showFocusStage('gate');
        $('intention-input').focus();
      }
      showToast('Pivoted into Focus Gate.');
    } else if (outcome === 'resisted') {
      showToast('Urge resisted and logged to Telemetry.');
    } else {
      showToast('Impulse yield logged honestly.');
    }
  }

  // --- Health Probe ---
  async function checkHealth() {
    try {
      const h = await api('/api/health');
      $('db-status-dot').classList.toggle('is-offline', !h.ok);
    } catch (_) {
      $('db-status-dot').classList.add('is-offline');
    }
  }

  // --- Event Wiring ---
  function bindEvents() {
    // Theme selector
    $('topbar-theme-select')?.addEventListener('change', (e) => {
      applyTheme(e.target.value);
    });

    // View switching
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Audio toggles, compact topbar select/mute & synced 0-100% volume sliders
    document.querySelectorAll('[data-audio]').forEach((btn) => {
      btn.addEventListener('click', () => audioEngine.setMode(btn.dataset.audio));
    });
    $('topbar-audio-select').addEventListener('change', (e) => {
      audioEngine.setMode(e.target.value);
    });
    $('topbar-audio-mute').addEventListener('click', () => {
      if (state.audioMode === 'off') {
        audioEngine.setMode(state.lastActiveAudioMode || 'rain');
      } else {
        audioEngine.setMode('off');
      }
    });
    $('topbar-audio-volume').addEventListener('input', (e) => {
      audioEngine.setVolumePct(Number(e.target.value));
    });
    $('noise-volume').addEventListener('input', (e) => {
      audioEngine.setVolumePct(Number(e.target.value));
    });

    // View 1: Gate form
    document.querySelectorAll('.duration-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedMinutes = Number(btn.dataset.minutes);
        document.querySelectorAll('.duration-pill').forEach((p) => p.classList.toggle('is-selected', p === btn));
      });
    });

    $('gate-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const intention = $('intention-input').value.trim();
      if (!intention) {
        $('gate-error').textContent = 'State your objective first.';
        return;
      }
      if (!$('barrier-confirm').checked) {
        $('gate-error').textContent = 'Confirm the anti-doomscroll barrier checkbox.';
        return;
      }
      $('gate-error').textContent = '';
      try {
        await enterMicroGate(intention, state.selectedMinutes, $('strict-mode-toggle').checked);
      } catch (err) {
        $('gate-error').textContent = err.message;
      }
    });

    // View 1: Micro-gate controls
    $('escalate-sprint-btn').addEventListener('click', () => enterDeepSprint());
    $('micro-pause-btn').addEventListener('click', toggleFocusTimerPause);
    $('micro-abort-btn').addEventListener('click', () => finishSprint('abandoned'));

    // View 1: Deep sprint controls
    $('sprint-pause-btn').addEventListener('click', toggleFocusTimerPause);

    // Persistent Topbar Mini-Sprint HUD
    $('mini-sprint-toggle-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFocusTimerPause();
    });
    $('mini-sprint-hud').addEventListener('click', (e) => {
      if (e.target.closest('#mini-sprint-toggle-btn')) return;
      switchView('focus');
    });
    $('mini-sprint-hud').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('#mini-sprint-toggle-btn')) {
        e.preventDefault();
        switchView('focus');
      }
    });
    $('sprint-complete-btn').addEventListener('click', () => {
      const pctElapsed = state.sprintTotalSec > 0
        ? Math.round((state.sprintElapsedSec / state.sprintTotalSec) * 100)
        : 100;
      if (state.sprintElapsedSec < state.sprintTotalSec * 0.8) {
        const actualMin = computeActualMinutes();
        $('early-complete-msg').textContent =
          `Only ${pctElapsed}% of your target sprint elapsed (${actualMin}m / ${state.selectedMinutes}m). Log as an honest early exit to keep Completion Rate accurate?`;
        $('early-complete-confirm').classList.remove('is-hidden');
        return;
      }
      finishSprint('completed');
    });
    $('early-log-abandoned-btn').addEventListener('click', () => finishSprint('abandoned'));
    $('early-mark-completed-btn').addEventListener('click', () => finishSprint('completed'));
    $('early-resume-btn').addEventListener('click', () => {
      $('early-complete-confirm').classList.add('is-hidden');
    });
    $('sprint-abort-btn').addEventListener('click', () => finishSprint('abandoned'));

    // View 1: Reflection
    $('reflection-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const reflection = $('reflection-input').value.trim();
      if (state.currentSession && reflection) {
        try {
          await api(`/api/sessions/${state.currentSession.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ reflection })
          });
          showToast('Reflection archived to SQLite vault.');
        } catch (err) {
          showToast(err.message);
          return;
        }
      }
      resetGate();
      loadTelemetryAndVault();
    });
    $('reflection-skip-btn').addEventListener('click', () => resetGate());

    // Ambient Canvas Visuals
    document.querySelectorAll('[data-canvas-theme]').forEach((btn) => {
      btn.addEventListener('click', () => ambientCanvas.setTheme(btn.dataset.canvasTheme));
    });
    window.addEventListener('resize', () => {
      if (state.canvasTheme !== 'off') ambientCanvas.resize();
    });

    // View 2: FocusTube Loader, Quick-Topic Launcher & Persistent Study Queue
    $('topic-search-input').addEventListener('input', (e) => {
      renderTopicLauncher(e.target.value);
    });
    $('topic-search-btn').addEventListener('click', () => {
      const q = $('topic-search-input').value.trim();
      const maybeId = extractYouTubeId(q);
      if (maybeId) {
        loadFocusTubeStream(q, '');
      } else {
        renderTopicLauncher(q);
      }
    });
    $('yt-url-input').addEventListener('input', () => {
      showYtError('');
      const nextId = extractYouTubeId($('yt-url-input').value);
      if (
        state.autoFilledTitleVideoId &&
        nextId !== state.autoFilledTitleVideoId &&
        $('yt-title-input').value.trim() === state.videoTitle
      ) {
        $('yt-title-input').value = '';
      }
    });
    $('yt-load-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const rawUrl = $('yt-url-input').value;
      const nextId = extractYouTubeId(rawUrl);
      const rawTitle = $('yt-title-input').value.trim();
      const isStalePreviousTitle = nextId && nextId !== state.videoId && rawTitle && rawTitle === state.videoTitle;
      const isAutoFilledSame = nextId && nextId === state.autoFilledTitleVideoId && rawTitle === state.videoTitle;
      if (isStalePreviousTitle) $('yt-title-input').value = '';
      const explicitManual = Boolean(rawTitle && !isStalePreviousTitle && !isAutoFilledSame);
      loadFocusTubeStream(rawUrl, explicitManual ? rawTitle : '', '', { manualTitle: explicitManual });
    });
    $('yt-queue-add-btn').addEventListener('click', addCurrentInputToQueue);
    $('queue-next-btn').addEventListener('click', () => {
      const nextItem = state.studyQueue.find((q) => !q.completed);
      if (!nextItem) {
        showToast('No unfinished streams in queue.');
        return;
      }
      loadFocusTubeStream(nextItem.video_id, nextItem.video_title, nextItem.author_name || '');
    });
    $('load-demo-stream-btn').addEventListener('click', () => {
      loadFocusTubeStream('https://www.youtube.com/watch?v=c85dS_3P42U', 'Deep Work & Cognitive Architecture Lecture');
    });

    // Study Clock controls
    $('clock-toggle-btn').addEventListener('click', () => {
      if (state.studyClockRunning) pauseStudyClock();
      else startStudyClock();
    });
    $('clock-back-btn').addEventListener('click', () => seekStreamTo(state.studyClockSec - 15));
    $('clock-fwd-btn').addEventListener('click', () => seekStreamTo(state.studyClockSec + 15));
    $('clock-set-btn').addEventListener('click', () => {
      const parsed = parseTimestampInput($('clock-manual-input').value);
      if (parsed === null) {
        showToast('Use MM:SS or seconds (e.g., 04:20)');
        return;
      }
      seekStreamTo(parsed);
      $('clock-manual-input').value = '';
    });

    // Auto-lock timestamp while typing in Markdown note input
    $('note-input').addEventListener('input', () => {
      const hasText = $('note-input').value.trim().length > 0;
      if ($('lock-ts-checkbox').checked && hasText && state.lockedTimestampSec === null) {
        state.lockedTimestampSec = state.studyClockSec;
        $('note-active-ts').textContent = `@ ${formatSec(state.lockedTimestampSec)} (LOCKED)`;
      } else if (!hasText) {
        state.lockedTimestampSec = null;
        syncStudyClockUI();
      }
    });

    $('note-input').addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        $('note-form').requestSubmit();
      }
    });

    $('note-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('note-error').textContent = '';
      if (!state.videoId) {
        $('note-error').textContent = 'Load a YouTube stream first.';
        return;
      }
      const noteText = $('note-input').value.trim();
      if (!noteText) {
        $('note-error').textContent = 'Note text cannot be empty.';
        return;
      }
      const ts = state.lockedTimestampSec !== null ? state.lockedTimestampSec : state.studyClockSec;
      try {
        await api('/api/notes', {
          method: 'POST',
          body: JSON.stringify({
            video_id: state.videoId,
            video_title: state.videoTitle,
            timestamp_sec: ts,
            note_text: noteText
          })
        });
        $('note-input').value = '';
        state.lockedTimestampSec = null;
        syncStudyClockUI();
        await refreshVideoNotes();
        loadTelemetryAndVault();
        showToast(`Note anchored @ ${formatSec(ts)}`);
      } catch (err) {
        $('note-error').textContent = err.message;
      }
    });

    $('export-video-notes-btn').addEventListener('click', () => {
      if (!state.videoId || !state.notesForVideo.length) {
        showToast('No notes to export for current stream.');
        return;
      }
      const md = formatNotesAsMarkdown(state.videoTitle, state.videoId, state.notesForVideo);
      downloadMarkdownFile(`doshe-${state.videoId}.md`, md);
    });

    // AI Study Coach: Mode buttons, BYOK Key Popover & Transcript Box
    document.querySelectorAll('[data-coach-mode]').forEach((btn) => {
      btn.addEventListener('click', () => runCoach(btn.dataset.coachMode));
    });
    $('coach-key-btn')?.addEventListener('click', () => {
      const pop = $('coach-key-popover');
      if (!pop) return;
      const open = pop.classList.contains('is-hidden');
      pop.classList.toggle('is-hidden', !open);
      if (open && $('coach-key-input')) {
        $('coach-key-input').value = getStoredGeminiKey();
        $('coach-key-input').focus();
      }
    });
    $('coach-key-close-btn')?.addEventListener('click', () => {
      $('coach-key-popover')?.classList.add('is-hidden');
    });
    $('coach-key-save-btn')?.addEventListener('click', () => {
      const val = $('coach-key-input')?.value.trim() || '';
      if (!val) {
        showToast('Enter a Gemini API key or click Clear.');
        return;
      }
      setStoredGeminiKey(val);
      $('coach-key-popover')?.classList.add('is-hidden');
      showToast('Gemini API key saved locally (excluded from backups).');
    });
    $('coach-key-clear-btn')?.addEventListener('click', () => {
      setStoredGeminiKey('');
      if ($('coach-key-input')) $('coach-key-input').value = '';
      showToast('Cleared local Gemini API key.');
    });
    $('coach-transcript-toggle')?.addEventListener('click', () => {
      const wrap = $('coach-transcript-wrap');
      if (!wrap) return;
      const opening = wrap.classList.contains('is-hidden');
      wrap.classList.toggle('is-hidden', !opening);
      if (opening) $('coach-transcript-input')?.focus();
    });
    $('coach-transcript-input')?.addEventListener('input', () => {
      const len = $('coach-transcript-input').value.trim().length;
      if ($('coach-transcript-count')) {
        $('coach-transcript-count').textContent = len > 0 ? `${len} chars attached` : '';
      }
    });
    $('coach-transcript-clear-btn')?.addEventListener('click', () => {
      if ($('coach-transcript-input')) $('coach-transcript-input').value = '';
      if ($('coach-transcript-count')) $('coach-transcript-count').textContent = '';
    });

    // Delegated click handlers (timestamp jump, interactive quiz, flashcards, open stream)
    document.addEventListener('click', (e) => {
      const seekBtn = e.target.closest('[data-seek-sec]');
      if (seekBtn) {
        seekStreamTo(Number(seekBtn.dataset.seekSec));
        return;
      }

      if (e.target.closest('#quiz-reset-btn')) {
        state.coachQuizAnswered = {};
        document.querySelectorAll('#coach-output .quiz-card').forEach((card) => {
          card.querySelectorAll('.quiz-opt-btn').forEach((b) => {
            b.disabled = false;
            b.classList.remove('is-correct', 'is-wrong');
          });
          card.querySelector('.quiz-explanation')?.classList.add('is-hidden');
        });
        updateQuizScoreUI();
        return;
      }

      const quizBtn = e.target.closest('.quiz-opt-btn');
      if (quizBtn) {
        const qId = quizBtn.dataset.quizId;
        const picked = Number(quizBtn.dataset.optIdx);
        const answer = Number(quizBtn.dataset.answerIdx);
        const card = $(`quiz-card-${qId}`);
        if (!card) return;
        card.querySelectorAll('.quiz-opt-btn').forEach((b, idx) => {
          b.disabled = true;
          if (idx === answer) b.classList.add('is-correct');
          else if (idx === picked) b.classList.add('is-wrong');
        });
        state.coachQuizAnswered[qId] = picked === answer;
        updateQuizScoreUI();
        const exp = $(`quiz-exp-${qId}`);
        if (exp) exp.classList.remove('is-hidden');
        return;
      }

      if (e.target.closest('#fc-card') || e.target.closest('#fc-flip-btn')) {
        state.coachFlashcardFlipped = !state.coachFlashcardFlipped;
        renderFlashcardView();
        return;
      }
      if (e.target.closest('#fc-prev-btn') && state.coachFlashcards.length) {
        state.coachFlashcardIdx = (state.coachFlashcardIdx - 1 + state.coachFlashcards.length) % state.coachFlashcards.length;
        state.coachFlashcardFlipped = false;
        renderFlashcardView();
        return;
      }
      if (e.target.closest('#fc-next-btn') && state.coachFlashcards.length) {
        state.coachFlashcardIdx = (state.coachFlashcardIdx + 1) % state.coachFlashcards.length;
        state.coachFlashcardFlipped = false;
        renderFlashcardView();
        return;
      }

      const openVid = e.target.closest('[data-open-video]');
      if (openVid) {
        switchView('focustube');
        loadFocusTubeStream(
          openVid.dataset.openVideo,
          openVid.dataset.openTitle || '',
          openVid.dataset.openAuthor || ''
        );
        return;
      }

      const delQueueBtn = e.target.closest('[data-queue-delete]');
      if (delQueueBtn) {
        const qId = delQueueBtn.dataset.queueDelete;
        api(`/api/queue/${qId}`, { method: 'DELETE' })
          .then(() => refreshStudyQueue())
          .catch((err) => showToast(err.message));
        return;
      }

      const delNoteBtn = e.target.closest('[data-note-delete]');
      if (delNoteBtn) {
        const nId = delNoteBtn.dataset.noteDelete;
        api(`/api/notes/${nId}`, { method: 'DELETE' })
          .then(async () => {
            if (state.videoId) await refreshVideoNotes();
            await loadTelemetryAndVault();
            showToast('Note deleted.');
          })
          .catch((err) => showToast(err.message));
        return;
      }

      const queuePreset = e.target.closest('[data-queue-preset]');
      if (queuePreset) {
        api('/api/queue', {
          method: 'POST',
          body: JSON.stringify({
            video_id: queuePreset.dataset.queuePreset,
            video_title: queuePreset.dataset.queueTitle || '',
            author_name: queuePreset.dataset.queueAuthor || ''
          })
        })
          .then(() => {
            refreshStudyQueue();
            showToast(`Queued: ${queuePreset.dataset.queueTitle || queuePreset.dataset.queuePreset}`);
          })
          .catch((err) => showToast(err.message));
        return;
      }

      const exportVid = e.target.closest('[data-export-video]');
      if (exportVid) {
        const vid = exportVid.dataset.exportVideo;
        const notes = state.allNotes.filter((n) => n.video_id === vid).sort((a, b) => a.timestamp_sec - b.timestamp_sec);
        if (notes.length) {
          downloadMarkdownFile(`doshe-${vid}.md`, formatNotesAsMarkdown(notes[0].video_title, vid, notes));
        }
      }
    });

    // Listen to YouTube postMessage time sync and embed error fallback events
    window.addEventListener('message', (event) => {
      if (!String(event.origin).includes('youtube')) return;
      try {
        const msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (msg && msg.info && typeof msg.info.currentTime === 'number' && event.source === $('yt-iframe')?.contentWindow) {
          state.studyClockSec = Math.floor(msg.info.currentTime);
          syncStudyClockUI();
        }
        if (msg && msg.event === 'onError') {
          if (event.source === $('ytm-iframe')?.contentWindow) {
            $('ytm-fallback-bar')?.classList.add('is-errored');
            $('ytm-fallback-bar')?.classList.remove('is-hidden');
            if ($('ytm-fallback-msg')) {
              $('ytm-fallback-msg').textContent = 'This YouTube track blocks embedded playback — open directly on YouTube:';
            }
          } else if (event.source === $('yt-iframe')?.contentWindow) {
            $('yt-fallback-bar')?.classList.add('is-errored');
            $('yt-fallback-bar')?.classList.remove('is-hidden');
            if ($('yt-fallback-msg')) {
              $('yt-fallback-msg').textContent = 'Embed restricted by video uploader — watch directly on YouTube:';
            }
          }
        }
      } catch (_) {
        // ignore non-JSON postMessages
      }
    });

    // Telemetry filters & export
    document.querySelectorAll('[data-session-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.sessionFilter = btn.dataset.sessionFilter;
        document.querySelectorAll('[data-session-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderSessionsList();
      });
    });
    $('export-all-notes-btn').addEventListener('click', exportAllNotesMarkdown);

    // Study queue completion checkbox delegation
    $('study-queue-list').addEventListener('change', (e) => {
      const cb = e.target.closest('[data-queue-toggle]');
      if (!cb) return;
      const qId = cb.dataset.queueToggle;
      api(`/api/queue/${qId}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: cb.checked })
      })
        .then(() => refreshStudyQueue())
        .catch((err) => showToast(err.message));
    });

    // Tab-Switch, Window Blur & Strict Breach Telemetry across BOTH 2m Micro-Gate & Deep Focus Sprint
    const isEmbeddedIframeFocused = () => {
      const el = document.activeElement;
      return Boolean(
        el &&
          el.tagName === 'IFRAME' &&
          ['yt-iframe', 'spotify-iframe', 'ytm-iframe', 'study-deck-iframe'].includes(el.id)
      );
    };

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        handleFocusLoss('Off-Tab Switch');
      }
    });

    let blurCheckTimer = null;
    window.addEventListener('blur', () => {
      if (document.hidden || isEmbeddedIframeFocused()) return;
      clearTimeout(blurCheckTimer);
      blurCheckTimer = setTimeout(() => {
        if (document.hidden || isEmbeddedIframeFocused()) return;
        handleFocusLoss('Window Switch');
      }, 45);
    });

    window.addEventListener('pagehide', () => {
      syncSessionTelemetryNow(true);
    });

    document.addEventListener('fullscreenchange', () => {
      if (
        !document.fullscreenElement &&
        !state.exitingFullscreenCleanly &&
        state.strictMode &&
        !state.timerPaused &&
        (state.focusStage === 'micro' || state.focusStage === 'sprint')
      ) {
        recordStrictBreach('Fullscreen Exit');
        syncSessionTelemetryNow(false);
      }
    });

    // Music Focus Drawer (Spotify + YouTube Music Tabs)
    $('open-spotify-drawer').addEventListener('click', () => toggleSpotifyDrawer());
    $('close-spotify-drawer').addEventListener('click', () => toggleSpotifyDrawer(false));
    document.querySelectorAll('[data-music-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setMusicDrawerTab(btn.dataset.musicTab));
    });
    $('spotify-form').addEventListener('submit', (e) => {
      e.preventDefault();
      loadSpotifyEmbed($('spotify-url-input').value);
    });
    document.querySelectorAll('[data-spotify-preset]').forEach((btn) => {
      btn.addEventListener('click', () => loadSpotifyEmbed(btn.dataset.spotifyPreset));
    });
    document.querySelectorAll('[data-ytm-preset]').forEach((btn) => {
      btn.addEventListener('click', () => loadYtmEmbed(btn.dataset.ytmPreset, btn.dataset.ytmLabel || ''));
    });
    $('ytm-url-form').addEventListener('submit', (e) => {
      e.preventDefault();
      loadYtmEmbed($('ytm-url-input').value);
    });
    $('ytm-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      searchYouTubeMusic($('ytm-search-input').value);
    });
    $('ytm-search-results').addEventListener('click', (e) => {
      const playBtn = e.target.closest('[data-ytm-load-result]');
      if (!playBtn) return;
      loadYtmEmbed(playBtn.dataset.ytmLoadResult, playBtn.dataset.ytmResultTitle || '');
    });

    // Task Backlog & Daily Top-3
    $('task-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = $('task-title-input').value.trim();
      if (!title) {
        showToast('Enter a task title first.');
        return;
      }
      const parsedEst = Math.min(20, Math.max(1, Number.parseInt($('task-est-input').value, 10) || 1));
      const priority = $('task-priority-select')?.value || 'medium';
      const isDaily = Boolean($('task-daily-input')?.checked);
      const dueDate = $('task-due-input')?.value || null;
      try {
        await api('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title,
            tag: $('task-tag-select').value || 'Study',
            priority,
            est_sprints: parsedEst,
            isDaily,
            dueDate,
            is_top3: false
          })
        });
        $('task-title-input').value = '';
        $('task-est-input').value = '1';
        if ($('task-priority-select')) $('task-priority-select').value = 'medium';
        if ($('task-daily-input')) $('task-daily-input').checked = false;
        if ($('task-due-input')) $('task-due-input').value = '';
        await refreshTasks();
        showToast(isDaily ? 'Daily habit added.' : 'Task added to backlog.');
      } catch (err) {
        showToast(err.message);
      }
    });

    document.querySelectorAll('[data-task-tag-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.taskTagFilter = btn.dataset.taskTagFilter;
        document.querySelectorAll('[data-task-tag-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderTasks();
      });
    });

    $('task-backlog-card').addEventListener('change', (e) => {
      const subCb = e.target.closest('[data-subtask-toggle]');
      if (subCb) {
        const [taskIdStr, subId] = subCb.dataset.subtaskToggle.split(':');
        const task = state.tasks.find((t) => t.id === Number(taskIdStr));
        if (!task) return;
        const nextSubs = (task.subtasks || []).map((st) =>
          st.id === subId ? { ...st, done: subCb.checked } : st
        );
        api(`/api/tasks/${task.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ subtasks: nextSubs })
        })
          .then(() => refreshTasks())
          .catch((err) => showToast(err.message));
        return;
      }

      const cb = e.target.closest('[data-task-toggle]');
      if (!cb) return;
      api(`/api/tasks/${cb.dataset.taskToggle}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: cb.checked ? 'done' : 'todo' })
      })
        .then(() => refreshTasks())
        .catch((err) => showToast(err.message));
    });

    $('task-clear-done-btn')?.addEventListener('click', async () => {
      const doneTasks = state.tasks.filter((t) => t.status === 'done');
      if (!doneTasks.length) return;
      try {
        await Promise.all(doneTasks.map((t) => api(`/api/tasks/${t.id}`, { method: 'DELETE' })));
        await refreshTasks();
        showToast(`Cleared ${doneTasks.length} completed task${doneTasks.length === 1 ? '' : 's'}.`);
      } catch (err) {
        showToast(err.message);
      }
    });

    $('task-backlog-card').addEventListener('submit', (e) => {
      const editForm = e.target.closest('[data-task-edit-form]');
      if (editForm) {
        e.preventDefault();
        const taskId = Number(editForm.dataset.taskEditForm);
        const newTitle = editForm.querySelector('.task-edit-title-input')?.value.trim() || '';
        if (!newTitle) {
          showToast('Task title cannot be empty.');
          return;
        }
        const newPrio = editForm.querySelector('.task-edit-prio')?.value || 'medium';
        const newDue = editForm.querySelector('.task-edit-due')?.value || null;
        api(`/api/tasks/${taskId}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: newTitle, priority: newPrio, dueDate: newDue })
        })
          .then(() => {
            state.editingTaskId = null;
            return refreshTasks();
          })
          .then(() => showToast('Task updated.'))
          .catch((err) => showToast(err.message));
        return;
      }

      const subForm = e.target.closest('[data-subtask-form]');
      if (!subForm) return;
      e.preventDefault();
      const taskId = Number(subForm.dataset.subtaskForm);
      const task = state.tasks.find((t) => t.id === taskId);
      const input = subForm.querySelector('.subtask-add-input');
      const subTitle = input?.value.trim() || '';
      if (!task || !subTitle) return;
      const nextSubs = [
        ...(task.subtasks || []),
        { id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, title: subTitle, done: false }
      ];
      api(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ subtasks: nextSubs })
      })
        .then(() => {
          state.expandedTaskIds.add(taskId);
          return refreshTasks();
        })
        .catch((err) => showToast(err.message));
    });

    $('task-backlog-card').addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-task-edit]');
      if (editBtn) {
        state.editingTaskId = Number(editBtn.dataset.taskEdit);
        renderTasks();
        $('task-backlog-card').querySelector(`[data-task-edit-form="${state.editingTaskId}"] .task-edit-title-input`)?.focus();
        return;
      }

      const cancelEditBtn = e.target.closest('[data-task-edit-cancel]');
      if (cancelEditBtn) {
        state.editingTaskId = null;
        renderTasks();
        return;
      }

      const toggleSub = e.target.closest('[data-task-subtasks-toggle]');
      if (toggleSub) {
        const id = Number(toggleSub.dataset.taskSubtasksToggle);
        if (state.expandedTaskIds.has(id)) state.expandedTaskIds.delete(id);
        else state.expandedTaskIds.add(id);
        renderTasks();
        return;
      }

      const delSub = e.target.closest('[data-subtask-del]');
      if (delSub) {
        const [taskIdStr, subId] = delSub.dataset.subtaskDel.split(':');
        const task = state.tasks.find((t) => t.id === Number(taskIdStr));
        if (!task) return;
        const nextSubs = (task.subtasks || []).filter((st) => st.id !== subId);
        api(`/api/tasks/${task.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ subtasks: nextSubs })
        })
          .then(() => refreshTasks())
          .catch((err) => showToast(err.message));
        return;
      }

      const starBtn = e.target.closest('[data-task-top3]');
      if (starBtn) {
        const id = Number(starBtn.dataset.taskTop3);
        const task = state.tasks.find((t) => t.id === id);
        if (!task) return;
        api(`/api/tasks/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ is_top3: !task.is_top3 })
        })
          .then(() => refreshTasks())
          .catch((err) => showToast(err.message));
        return;
      }

      const focusBtn = e.target.closest('[data-task-focus]');
      if (focusBtn) {
        focusTaskById(focusBtn.dataset.taskFocus);
        return;
      }

      const delBtn = e.target.closest('[data-task-delete]');
      if (delBtn) {
        api(`/api/tasks/${delBtn.dataset.taskDelete}`, { method: 'DELETE' })
          .then(() => refreshTasks())
          .catch((err) => showToast(err.message));
      }
    });

    // Urge Shield modal & 3-mode diversion events
    $('open-urge-shield').addEventListener('click', openUrgeShield);
    $('urge-close-btn').addEventListener('click', closeUrgeShield);
    $('urge-backdrop').addEventListener('click', (e) => {
      if (e.target === $('urge-backdrop')) closeUrgeShield();
    });
    document.querySelectorAll('[data-urge-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setUrgeDiversionMode(btn.dataset.urgeMode));
    });
    $('stroop-options').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-stroop-pick]');
      if (!btn) return;
      if (btn.dataset.stroopPick === state.stroopAnswer) {
        state.stroopStreak += 1;
        state.stroopHits += 1;
      } else {
        state.stroopStreak = 0;
      }
      nextStroopTrial();
    });
    document.querySelectorAll('[data-urge-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-urge-source]').forEach((b) => b.classList.toggle('is-active', b === btn));
        $('urge-source-input').value = btn.dataset.urgeSource;
      });
    });
    $('urge-resist-btn').addEventListener('click', () => logUrgeAndExit('resisted'));
    $('urge-pivot-btn').addEventListener('click', () => logUrgeAndExit('pivoted'));
    $('urge-yield-btn').addEventListener('click', () => logUrgeAndExit('yielded'));

    // Command Palette
    $('open-cmd-palette').addEventListener('click', openCommandPalette);
    $('cmd-backdrop').addEventListener('click', (e) => {
      if (e.target === $('cmd-backdrop')) closeCommandPalette();
    });
    $('cmd-search-input').addEventListener('input', () => {
      state.cmdSelectedIndex = 0;
      renderCommandPaletteResults();
    });
    $('cmd-search-input').addEventListener('keydown', (e) => {
      const items = getPaletteCommands($('cmd-search-input').value);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.cmdSelectedIndex = (state.cmdSelectedIndex + 1) % Math.max(1, items.length);
        renderCommandPaletteResults();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.cmdSelectedIndex = (state.cmdSelectedIndex - 1 + Math.max(1, items.length)) % Math.max(1, items.length);
        renderCommandPaletteResults();
      } else if (e.key === 'Enter' && items[state.cmdSelectedIndex]) {
        e.preventDefault();
        const chosen = items[state.cmdSelectedIndex];
        closeCommandPalette();
        chosen.run();
      } else if (e.key === 'Escape') {
        closeCommandPalette();
      }
    });
    $('cmd-results').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmd-idx]');
      if (!btn) return;
      const items = getPaletteCommands($('cmd-search-input').value);
      const chosen = items[Number(btn.dataset.cmdIdx)];
      if (chosen) {
        closeCommandPalette();
        chosen.run();
      }
    });

    // Global Ctrl+K / Cmd+K shortcut
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if ($('cmd-backdrop').classList.contains('is-hidden')) {
          openCommandPalette();
        } else {
          closeCommandPalette();
        }
      } else if (e.key === 'Escape' && !$('cmd-backdrop').classList.contains('is-hidden')) {
        closeCommandPalette();
      } else if (e.key === 'Escape' && !$('urge-backdrop').classList.contains('is-hidden')) {
        closeUrgeShield();
      }
    });
  }

  // --- Pass 2: Custom Target Deadline Pill ---
  function formatTargetRemaining(targetMs) {
    const diff = targetMs - Date.now();
    if (diff <= 0) return 'DUE NOW';
    const totalMins = Math.floor(diff / 60000);
    const days = Math.floor(totalMins / (60 * 24));
    const hours = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    if (days > 0) return `${days}d ${hours}h left`;
    if (hours > 0) return `${hours}h ${mins}m left`;
    return `${Math.max(1, mins)}m left`;
  }

  function renderTargetDatePill() {
    const btn = $('target-date-btn');
    const clearBtn = $('target-date-clear-inline');
    if (!btn || !clearBtn) return;

    const saved = localApiStore.readJson('target_date', null);
    if (!saved || !saved.label || !saved.targetIso) {
      btn.textContent = '+ Set Target Date';
      btn.classList.remove('has-target');
      btn.title = 'Set optional target deadline';
      clearBtn.classList.add('is-hidden');
      return;
    }

    const ms = Date.parse(saved.targetIso);
    if (!Number.isFinite(ms)) {
      btn.textContent = '+ Set Target Date';
      btn.classList.remove('has-target');
      clearBtn.classList.add('is-hidden');
      return;
    }

    const rem = formatTargetRemaining(ms);
    btn.textContent = `TARGET: ${saved.label.toUpperCase()} · ${rem}`;
    btn.classList.add('has-target');
    btn.title = 'Click to edit target deadline';
    clearBtn.classList.remove('is-hidden');
  }

  function clearTargetDate() {
    try {
      window.localStorage?.removeItem('doshe_v1_target_date');
    } catch (_) {
      // ignore
    }
    localApiStore.writeJson('target_date', null);
    $('target-date-editor')?.classList.add('is-hidden');
    renderTargetDatePill();
    showToast('Target deadline cleared.');
  }

  // --- Pass 2: 04 Study Deck (Local HTML/PDF Reader + Pinned URLs) ---
  function revokeStudyBlob() {
    if (state.studyBlobUrl) {
      try {
        URL.revokeObjectURL(state.studyBlobUrl);
      } catch (_) {
        // ignore
      }
      state.studyBlobUrl = '';
    }
  }

  function showStudyViewer(kindLabel, titleText, iframeSrc, externalUrl = '') {
    $('study-viewer-kind').textContent = kindLabel;
    $('study-viewer-title').textContent = titleText;
    const ext = $('study-external-link');
    if (externalUrl) {
      ext.href = externalUrl;
      ext.classList.remove('is-hidden');
    } else {
      ext.href = '#';
      ext.classList.add('is-hidden');
    }
    $('study-fullscreen-btn').classList.remove('is-hidden');
    $('study-close-btn').classList.remove('is-hidden');
    $('study-deck-empty').classList.add('is-hidden');
    const iframe = $('study-deck-iframe');
    iframe.src = iframeSrc;
    iframe.classList.remove('is-hidden');
  }

  function closeStudyViewer() {
    revokeStudyBlob();
    state.studyActiveSource = null;
    const iframe = $('study-deck-iframe');
    if (iframe) {
      iframe.src = 'about:blank';
      iframe.classList.add('is-hidden');
    }
    $('study-deck-empty')?.classList.remove('is-hidden');
    $('study-viewer-kind').textContent = 'IDLE';
    $('study-viewer-title').textContent = 'No document or site loaded';
    $('study-external-link')?.classList.add('is-hidden');
    $('study-fullscreen-btn')?.classList.add('is-hidden');
    $('study-close-btn')?.classList.add('is-hidden');
    if ($('study-file-input')) $('study-file-input').value = '';
  }

  async function openStudyLocalFile(file) {
    const errEl = $('study-file-error');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('is-hidden');
    }
    if (!file) return;

    const name = String(file.name || 'document');
    const lower = name.toLowerCase();
    const isHtml = lower.endsWith('.html') || lower.endsWith('.htm') || file.type === 'text/html';
    const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';

    if (!isHtml && !isPdf) {
      if (errEl) {
        errEl.textContent = 'Unsupported file type. Choose a .html, .htm, or .pdf file.';
        errEl.classList.remove('is-hidden');
      }
      showToast('Select a .html or .pdf file.');
      return;
    }

    revokeStudyBlob();
    let blobUrl = '';
    if (isHtml) {
      const htmlText = await file.text();
      const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
      blobUrl = URL.createObjectURL(blob);
    } else {
      blobUrl = URL.createObjectURL(file);
    }

    state.studyBlobUrl = blobUrl;
    state.studyActiveSource = { type: isHtml ? 'html' : 'pdf', name };
    showStudyViewer(isHtml ? 'LOCAL HTML' : 'LOCAL PDF', name, blobUrl);
    showToast(`Opened in Study Deck: ${name}`);
  }

  function validateStudySiteUrl(raw) {
    const clean = String(raw || '').trim();
    if (!clean || /\s/.test(clean)) return null;
    try {
      const url = new URL(clean);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      return url.href;
    } catch (_) {
      return null;
    }
  }

  function renderPinnedSites() {
    const container = $('study-pinned-list');
    if (!container) return;
    const sites = localApiStore.readJson('pinned_sites', []);
    state.pinnedSites = Array.isArray(sites) ? sites : [];

    if (!state.pinnedSites.length) {
      container.innerHTML = `<div class="empty-notes-state">No pinned study sites yet.</div>`;
      return;
    }

    container.innerHTML = state.pinnedSites
      .map((site) => {
        let host = site.url;
        try {
          host = new URL(site.url).hostname;
        } catch (_) {
          // keep full
        }
        return `
          <div class="study-pinned-row">
            <div class="study-pinned-meta">
              <span class="study-pinned-title">${escapeHtml(site.label || host)}</span>
              <span class="study-pinned-url mono">${escapeHtml(site.url)}</span>
            </div>
            <div class="study-pinned-actions">
              <button type="button" class="btn-ghost btn-sm" data-study-load-pin="${escapeHtml(site.id)}">Load</button>
              <button type="button" class="btn-danger-ghost btn-sm" data-study-del-pin="${escapeHtml(site.id)}" title="Remove pinned site">&times;</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function loadStudyUrlInDeck(rawUrl, optionalLabel = '') {
    const errEl = $('study-url-error');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('is-hidden');
    }
    const validHref = validateStudySiteUrl(rawUrl);
    if (!validHref) {
      const msg = 'Enter a valid https:// (or http://) URL.';
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.remove('is-hidden');
      }
      showToast(msg);
      return null;
    }

    revokeStudyBlob();
    let label = String(optionalLabel || '').trim();
    if (!label) {
      try {
        label = new URL(validHref).hostname;
      } catch (_) {
        label = validHref;
      }
    }
    state.studyActiveSource = { type: 'url', url: validHref, name: label };
    showStudyViewer('LIVE SITE', label, validHref, validHref);
    showToast(`Loaded site: ${label}`);
    return { url: validHref, label };
  }

  function pinStudyUrl() {
    const parsed = loadStudyUrlInDeck($('study-url-input').value, $('study-label-input').value);
    if (!parsed) return;

    const sites = localApiStore.readJson('pinned_sites', []);
    const list = Array.isArray(sites) ? sites : [];
    const exists = list.some((s) => s.url === parsed.url);
    if (!exists) {
      list.unshift({
        id: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        url: parsed.url,
        label: parsed.label
      });
      localApiStore.writeJson('pinned_sites', list);
      renderPinnedSites();
    }
    $('study-url-input').value = '';
    $('study-label-input').value = '';
    showToast(exists ? 'Already pinned — loaded in Study Deck.' : `Pinned: ${parsed.label}`);
  }

  // --- Pass 2: 1-Click Vault Backup & Restore (.json) ---
  function setBackupStatus(message, isError = false) {
    const el = $('backup-status-msg');
    if (!el) return;
    if (!message) {
      el.textContent = '';
      el.classList.add('is-hidden');
      el.classList.remove('backup-status-ok');
      return;
    }
    el.textContent = message;
    el.classList.remove('is-hidden');
    el.classList.toggle('backup-status-ok', !isError);
  }

  async function exportVaultBackupJson() {
    setBackupStatus('');
    let snapshotData;
    if (state.staticApiMode) {
      snapshotData = localApiStore.exportAllData();
    } else {
      try {
        const [sessRes, tasksRes, notesRes, queueRes, urgesRes] = await Promise.all([
          api('/api/sessions?limit=500'),
          api('/api/tasks'),
          api('/api/notes'),
          api('/api/queue'),
          api('/api/urges')
        ]);
        snapshotData = {
          sessions: sessRes.sessions || [],
          tasks: tasksRes.tasks || [],
          notes: notesRes.notes || [],
          queue: queueRes.queue || [],
          urges: urgesRes.urges || [],
          pinned_sites: localApiStore.readJson('pinned_sites', []),
          target_date: localApiStore.readJson('target_date', null),
          preferences: localApiStore.readJson('prefs', {
            audioVolumePct: state.audioVolumePct,
            canvasTheme: state.canvasTheme
          })
        };
      } catch (_) {
        snapshotData = localApiStore.exportAllData();
      }
    }

    const payload = {
      schema: 'doshe-backup-v1',
      exported_at: new Date().toISOString(),
      data: snapshotData
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `doshe-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBackupStatus(`Exported backup (${snapshotData.tasks.length} tasks, ${snapshotData.sessions.length} sessions, ${snapshotData.notes.length} notes).`, false);
    showToast('Backup exported (.json).');
  }

  async function importVaultBackupFile(file) {
    setBackupStatus('');
    if (!file) return;

    let parsed;
    try {
      const text = await file.text();
      parsed = JSON.parse(text);
    } catch (_) {
      setBackupStatus('Invalid JSON file. Could not parse backup.', true);
      showToast('Invalid JSON backup file.');
      return;
    }

    const data = parsed && parsed.schema === 'doshe-backup-v1' && parsed.data && typeof parsed.data === 'object'
      ? parsed.data
      : parsed;

    const validSchema =
      data &&
      typeof data === 'object' &&
      Array.isArray(data.sessions) &&
      Array.isArray(data.tasks) &&
      Array.isArray(data.notes) &&
      Array.isArray(data.queue) &&
      Array.isArray(data.urges);

    if (!validSchema) {
      setBackupStatus('Invalid DOSHE backup structure. Expected tasks, sessions, notes, queue, and urges arrays.', true);
      showToast('Invalid DOSHE backup format.');
      return;
    }

    localApiStore.importAllData(data);

    if (data.preferences && typeof data.preferences === 'object') {
      if (Number.isFinite(Number(data.preferences.audioVolumePct))) {
        audioEngine.setVolumePct(Number(data.preferences.audioVolumePct), false);
      }
      if (typeof data.preferences.canvasTheme === 'string') {
        ambientCanvas.setTheme(data.preferences.canvasTheme);
      }
      if (typeof data.preferences.theme === 'string') {
        applyTheme(data.preferences.theme);
      }
    }

    renderPinnedSites();
    renderTargetDatePill();

    if (state.staticApiMode) {
      await Promise.all([loadTelemetryAndVault(), refreshStudyQueue(), refreshTasks()]);
    } else {
      // Populate UI state immediately when Express doesn't import client snapshots directly
      state.tasks = data.tasks;
      state.sessions = data.sessions;
      state.allNotes = data.notes;
      state.studyQueue = data.queue;
      renderTasks();
      renderStudyQueue();
      renderVaultNotes();
      renderSessionsList();
    }

    setBackupStatus(`Restored ${data.tasks.length} tasks, ${data.sessions.length} sessions, ${data.notes.length} notes, and ${(data.pinned_sites || []).length} pinned sites into localStorage.`, false);
    showToast('Backup restored from .json snapshot.');
  }

  function bindPass2Events() {
    // Target Deadline Pill
    $('target-date-btn').addEventListener('click', () => {
      const editor = $('target-date-editor');
      const willShow = editor.classList.contains('is-hidden');
      editor.classList.toggle('is-hidden', !willShow);
      $('target-date-error').classList.add('is-hidden');
      if (willShow) {
        const saved = localApiStore.readJson('target_date', null);
        if (saved && saved.label && saved.targetIso) {
          $('target-label-input').value = saved.label;
          $('target-datetime-input').value = saved.targetIso.slice(0, 16);
        }
        $('target-label-input').focus();
      }
    });
    $('target-date-clear-inline').addEventListener('click', clearTargetDate);
    $('target-cancel-btn').addEventListener('click', () => {
      $('target-date-editor').classList.add('is-hidden');
    });
    $('target-date-editor').addEventListener('submit', (e) => {
      e.preventDefault();
      const label = $('target-label-input').value.trim();
      const dtVal = $('target-datetime-input').value.trim();
      const errEl = $('target-date-error');
      if (!label || !dtVal || !Number.isFinite(Date.parse(dtVal))) {
        errEl.textContent = 'Enter both a label and a valid date/time.';
        errEl.classList.remove('is-hidden');
        return;
      }
      errEl.classList.add('is-hidden');
      localApiStore.writeJson('target_date', { label, targetIso: new Date(dtVal).toISOString() });
      $('target-date-editor').classList.add('is-hidden');
      renderTargetDatePill();
      showToast(`Target set: ${label}`);
    });

    // 04 Study Deck
    const dropzone = $('study-file-dropzone');
    const fileInput = $('study-file-input');
    $('study-file-browse-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      if (e.dataTransfer?.files?.length) {
        openStudyLocalFile(e.dataTransfer.files[0]);
      }
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files?.length) {
        openStudyLocalFile(fileInput.files[0]);
      }
    });

    $('study-pin-form').addEventListener('submit', (e) => {
      e.preventDefault();
      loadStudyUrlInDeck($('study-url-input').value, $('study-label-input').value);
    });
    $('study-pin-add-btn').addEventListener('click', pinStudyUrl);
    $('study-pinned-list').addEventListener('click', (e) => {
      const loadBtn = e.target.closest('[data-study-load-pin]');
      if (loadBtn) {
        const pin = state.pinnedSites.find((s) => s.id === loadBtn.dataset.studyLoadPin);
        if (pin) loadStudyUrlInDeck(pin.url, pin.label);
        return;
      }
      const delBtn = e.target.closest('[data-study-del-pin]');
      if (delBtn) {
        const next = state.pinnedSites.filter((s) => s.id !== delBtn.dataset.studyDelPin);
        localApiStore.writeJson('pinned_sites', next);
        renderPinnedSites();
        showToast('Pinned site removed.');
      }
    });

    $('study-close-btn').addEventListener('click', closeStudyViewer);
    $('study-fullscreen-btn').addEventListener('click', () => {
      const wrap = $('study-deck-frame-wrap');
      if (!wrap) return;
      if (document.fullscreenElement === wrap && document.exitFullscreen) {
        state.exitingFullscreenCleanly = true;
        document.exitFullscreen().catch(() => {}).finally(() => {
          state.exitingFullscreenCleanly = false;
        });
      } else if (wrap.requestFullscreen) {
        wrap.requestFullscreen().catch(() => showToast('Fullscreen blocked by browser policy.'));
      }
    });

    // Vault Backup & Restore (.json)
    $('export-backup-btn').addEventListener('click', exportVaultBackupJson);
    const importInput = $('import-backup-input');
    importInput.addEventListener('change', async () => {
      if (importInput.files?.length) {
        await importVaultBackupFile(importInput.files[0]);
        importInput.value = '';
      }
    });
  }

  // --- Bootstrap ---
  (async function bootstrap() {
    const savedPrefs = localApiStore.readJson('prefs', null);
    let storedTheme = 'obsidian';
    try {
      storedTheme = window.localStorage?.getItem('doshe_v1_theme') || savedPrefs?.theme || 'obsidian';
    } catch (_) {
      storedTheme = savedPrefs?.theme || 'obsidian';
    }
    applyTheme(storedTheme, false);
    if (savedPrefs && Number.isFinite(Number(savedPrefs.audioVolumePct))) {
      state.audioVolumePct = Math.max(0, Math.min(100, Number(savedPrefs.audioVolumePct)));
    }
    bindEvents();
    bindPass2Events();
    syncCoachModeBadge(getStoredGeminiKey() ? 'key_ready' : 'offline');
    audioEngine.setVolumePct(state.audioVolumePct, false);
    if (savedPrefs && typeof savedPrefs.canvasTheme === 'string' && savedPrefs.canvasTheme !== 'off') {
      ambientCanvas.setTheme(savedPrefs.canvasTheme);
    }
    updateHalo('micro-halo-circle', 1);
    updateHalo('sprint-halo-circle', 1);
    renderTopicLauncher();
    renderTargetDatePill();
    renderPinnedSites();
    setInterval(renderTargetDatePill, 30000);
    setInterval(() => {
      const todayKey = getLocalDateKey();
      if (todayKey !== state.lastKnownDateKey) {
        state.lastKnownDateKey = todayKey;
        refreshTasks();
      }
    }, 60000);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    await checkHealth();
    loadTelemetryAndVault();
    refreshStudyQueue();
    refreshTasks();
  })();
})();
