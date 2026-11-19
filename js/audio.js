// 糸島トゥクトゥク 音響システム
// プロシージャルWeb Audio BGM（全4曲）＋ 効果音 ＋ 音量・ミュート制御 ＋ localStorage保持
const mtof = (m) => (m <= 0 ? 0 : 440 * Math.pow(2, (m - 69) / 12));

export const BGM_TRACKS = [
  { id: 'seaside', name: 'Seaside Rush', genre: '王道レース・ファンキーポップ', desc: '軽快なビートとシンセブラスが響く爽快な海岸レースチューン' },
  { id: 'sunset',  name: 'Sunset Chill', genre: 'サンセット・チルウェイヴ', desc: '夕暮れのサンセットロードを優雅に流すメロウなシティポップ' },
  { id: 'yamakasa', name: 'Yamakasa Matsuri', genre: '糸島山笠・和風ロック', desc: '篠笛と和太鼓の疾走リズムが血湧き肉躍る祭りサウンド' },
  { id: 'cyber',   name: 'Cyber Itoshima', genre: '九大サイバーテクノ', desc: '元岡丘陵と学研都市の未来をイメージした高速アシッドテクノ' },
];

export class AudioManager {
  constructor() {
    this.ac = null;
    this.master = null;
    this.bgmGain = null;
    this.sfxGain = null;

    // 音量設定（localStorageから読み込み、なければデフォルト）
    this.bgmVolume = parseFloat(localStorage.getItem('itoshima_bgm_vol') ?? '0.55');
    this.sfxVolume = parseFloat(localStorage.getItem('itoshima_sfx_vol') ?? '0.65');
    this.isMuted = (localStorage.getItem('itoshima_muted') === 'true');
    this.currentTrackId = localStorage.getItem('itoshima_bgm_track') || 'seaside';

    // BGMシーケンサー管理
    this.seqTimer = null;
    this.nextStepTime = 0;
    this.currentStep = 0;
    this.isPlayingBgm = false;
    this.activeNodes = [];

    // SE用共通ノイズバッファ
    this.noiseBuf = null;
    this.engine = null;
  }

  // AudioContextの初期化（ユーザー操作で呼び出し）
  init() {
    if (this.ac) {
      if (this.ac.state === 'suspended') this.ac.resume();
      return;
    }
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      this.ac = ac;

      // マスターゲイン
      this.master = ac.createGain();
      this.master.gain.value = this.isMuted ? 0 : 1.0;
      this.master.connect(ac.destination);

      // BGMゲイン
      this.bgmGain = ac.createGain();
      this.bgmGain.gain.value = this.bgmVolume;
      this.bgmGain.connect(this.master);

      // SFXゲイン
      this.sfxGain = ac.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(this.master);

      // エンジン音（トゥクトゥク単気筒風）
      const o1 = ac.createOscillator(), o2 = ac.createOscillator();
      const ef = ac.createBiquadFilter(), eg = ac.createGain();
      o1.type = 'sawtooth'; o2.type = 'triangle';
      ef.type = 'lowpass'; ef.frequency.value = 450;
      eg.gain.value = 0.05;
      o1.connect(ef); o2.connect(ef); ef.connect(eg); eg.connect(this.sfxGain);
      o1.start(); o2.start();
      this.engine = { o1, o2, ef, eg };

      // ノイズバッファ生成
      const nb = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
      const d = nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.5);
      this.noiseBuf = nb;

      // 保存されていたBGMの再生開始
      this.playBgm(this.currentTrackId);
    } catch (e) {
      console.warn('Web Audio init failed:', e);
    }
  }

  // 音量・ミュート操作
  setBgmVolume(val) {
    this.bgmVolume = Math.max(0, Math.min(1, val));
    if (this.bgmGain && this.ac) {
      this.bgmGain.gain.setTargetAtTime(this.bgmVolume, this.ac.currentTime, 0.04);
    }
    localStorage.setItem('itoshima_bgm_vol', this.bgmVolume.toFixed(2));
  }

  setSfxVolume(val) {
    this.sfxVolume = Math.max(0, Math.min(1, val));
    if (this.sfxGain && this.ac) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ac.currentTime, 0.04);
    }
    localStorage.setItem('itoshima_sfx_vol', this.sfxVolume.toFixed(2));
  }

  setMute(mute) {
    this.isMuted = !!mute;
    if (this.master && this.ac) {
      this.master.gain.setTargetAtTime(this.isMuted ? 0 : 1.0, this.ac.currentTime, 0.03);
    }
    localStorage.setItem('itoshima_muted', this.isMuted ? 'true' : 'false');
  }

  toggleMute() {
    this.setMute(!this.isMuted);
    return this.isMuted;
  }

  // ============================================================
  // プロシージャル BGM シーケンサー
  // ============================================================
  playBgm(trackId) {
    if (!this.ac) {
      this.currentTrackId = trackId || this.currentTrackId;
      localStorage.setItem('itoshima_bgm_track', this.currentTrackId);
      return;
    }
    const found = BGM_TRACKS.find(t => t.id === trackId);
    if (found) {
      this.currentTrackId = trackId;
      localStorage.setItem('itoshima_bgm_track', trackId);
    }

    this.stopBgm();
    this.isPlayingBgm = true;
    this.currentStep = 0;
    this.nextStepTime = this.ac.currentTime + 0.05;

    // スケジューラータイマー（ルックアヘッド方式）
    const schedule = () => {
      if (!this.isPlayingBgm || !this.ac) return;
      while (this.nextStepTime < this.ac.currentTime + 0.12) {
        this.scheduleStep(this.currentTrackId, this.currentStep, this.nextStepTime);
        const tempo = this.getTrackTempo(this.currentTrackId);
        const stepSec = (60 / tempo) / 4; // 16分音符
        this.nextStepTime += stepSec;
        this.currentStep = (this.currentStep + 1) % 32;
      }
      this.seqTimer = setTimeout(schedule, 25);
    };
    schedule();
  }

  stopBgm() {
    this.isPlayingBgm = false;
    if (this.seqTimer) {
      clearTimeout(this.seqTimer);
      this.seqTimer = null;
    }
  }

  getTrackTempo(trackId) {
    switch (trackId) {
      case 'sunset': return 94;
      case 'yamakasa': return 146;
      case 'cyber': return 134;
      case 'seaside':
      default: return 138;
    }
  }

  // 1ステップ分の発音スケジューリング
  scheduleStep(trackId, step, time) {
    switch (trackId) {
      case 'sunset':
        this.scheduleSunset(step, time);
        break;
      case 'yamakasa':
        this.scheduleYamakasa(step, time);
        break;
      case 'cyber':
        this.scheduleCyber(step, time);
        break;
      case 'seaside':
      default:
        this.scheduleSeaside(step, time);
        break;
    }
  }

  // ------------------------------------------------------------
  // 1. Seaside Rush（王道レース・ファンキーポップ）
  // ------------------------------------------------------------
  scheduleSeaside(step, t) {
    // ドラム：4つ打ちキック + 2/4拍スネア + 裏打ちハイハット
    if (step % 4 === 0) {
      this.synthKick(t, 140, 42, 0.22, 0.7);
    }
    if (step % 8 === 4) {
      this.synthSnare(t, 0.18, 0.6);
    }
    if (step % 2 === 1) {
      this.synthHiHat(t, false, 0.05, 0.35);
    } else if (step % 4 === 2) {
      this.synthHiHat(t, true, 0.12, 0.45);
    }

    // ベースライン（ファンキー・オクターブスラップ）
    // コード: F(0-7) -> G(8-15) -> Em(16-23) -> Am(24-31)
    const basePats = [
      // F (root: 41 = F1, 53 = F2)
      41, 0, 53, 41, 0, 53, 41, 51,
      // G (root: 43 = G1, 55 = G2)
      43, 0, 55, 43, 0, 55, 43, 53,
      // Em (root: 40 = E1, 52 = E2)
      40, 0, 52, 40, 0, 52, 40, 50,
      // Am (root: 45 = A1, 57 = A2)
      45, 0, 57, 45, 47, 57, 55, 52
    ];
    const bNote = basePats[step];
    if (bNote > 0) {
      this.synthBass(t, mtof(bNote), 0.14, 'sawtooth', 750, 0.55);
    }

    // ブラス＆コードシンセ（ファンキーリフ）
    const chordPats = [
      // F chord (F3, A3, C4)
      [53, 57, 60], 0, [53, 57, 60], 0, 0, [53, 57, 60], 0, 0,
      // G chord (G3, B3, D4)
      [55, 59, 62], 0, [55, 59, 62], 0, 0, [55, 59, 62], 0, [57, 60, 64],
      // Em chord (E3, G3, B3)
      [52, 55, 59], 0, [52, 55, 59], 0, 0, [52, 55, 59], 0, 0,
      // Am chord (A3, C4, E4)
      [57, 60, 64], 0, [57, 60, 64], 0, [55, 59, 62], 0, [53, 57, 60], 0
    ];
    const ch = chordPats[step];
    if (Array.isArray(ch)) {
      ch.forEach(n => this.synthLead(t, mtof(n + 12), 0.16, 'sawtooth', 1800, 0.22));
    }

    // メロディリード（爽快なリフ）
    const mPats = [
      65, 0, 69, 72, 74, 0, 72, 0,
      74, 76, 74, 72, 69, 0, 71, 72,
      76, 0, 74, 72, 71, 0, 67, 0,
      69, 72, 76, 79, 76, 74, 72, 69
    ];
    const mNote = mPats[step];
    if (mNote > 0) {
      this.synthLead(t, mtof(mNote), 0.12, 'square', 2400, 0.28);
    }
  }

  // ------------------------------------------------------------
  // 2. Sunset Chill（サンセット・チルウェイヴ）
  // ------------------------------------------------------------
  scheduleSunset(step, t) {
    // ゆったりしたローファイビート
    if (step === 0 || step === 10 || step === 16 || step === 26) {
      this.synthKick(t, 110, 38, 0.3, 0.65);
    }
    if (step === 8 || step === 24) {
      this.synthSnare(t, 0.22, 0.45);
    }
    // ハット：細かなローファイ・シャッフル
    if (step % 2 === 0 || step % 6 === 3) {
      this.synthHiHat(t, false, 0.04, 0.2);
    }

    // メロウなサブベース
    // FM7 -> Em7 -> Dm7 -> CM7
    const bassPats = [
      41, 0, 0, 41, 0, 0, 41, 0, // F
      40, 0, 0, 40, 0, 0, 40, 0, // E
      38, 0, 0, 38, 0, 0, 38, 0, // D
      36, 0, 0, 36, 0, 43, 40, 38 // C
    ];
    const bNote = bassPats[step];
    if (bNote > 0) {
      this.synthBass(t, mtof(bNote), 0.35, 'triangle', 420, 0.65);
    }

    // 甘いエレピ調コード（FM7, Em7, Dm7, CM7）
    const epPats = [
      // FM7 (F4, A4, C5, E5)
      [65, 69, 72, 76], 0, 0, [65, 69, 72, 76], 0, 0, [65, 69, 72, 76], 0,
      // Em7 (E4, G4, B4, D5)
      [64, 67, 71, 74], 0, 0, [64, 67, 71, 74], 0, 0, [64, 67, 71, 74], 0,
      // Dm7 (D4, F4, A4, C5)
      [62, 65, 69, 72], 0, 0, [62, 65, 69, 72], 0, 0, [62, 65, 69, 72], 0,
      // CM7 (C4, E4, G4, B4)
      [60, 64, 67, 71], 0, 0, [60, 64, 67, 71], 0, 0, [62, 65, 69, 72], 0
    ];
    const ep = epPats[step];
    if (Array.isArray(ep)) {
      ep.forEach((n, idx) => {
        this.synthLead(t + idx * 0.015, mtof(n), 0.38, 'sine', 1600, 0.16);
      });
    }

    // チルなギター/ベル風オブリガート
    const bellPats = [
      0, 0, 76, 0, 72, 0, 74, 0,
      0, 79, 0, 76, 0, 74, 0, 0,
      0, 0, 72, 0, 69, 0, 72, 0,
      76, 0, 74, 0, 72, 0, 71, 0
    ];
    const bl = bellPats[step];
    if (bl > 0) {
      this.synthLead(t, mtof(bl), 0.28, 'triangle', 2200, 0.22);
    }
  }

  // ------------------------------------------------------------
  // 3. Yamakasa Matsuri（和風祭りロック）
  // ------------------------------------------------------------
  scheduleYamakasa(step, t) {
    // 和太鼓（重低音ドン！）
    if (step === 0 || step === 6 || step === 8 || step === 14 || step === 16 || step === 22 || step === 24 || step === 30) {
      this.synthTaiko(t, 130, 45, 0.35, 0.85);
    }
    // 締太鼓（カン・コ・カッカッ）
    if (step % 2 === 1 || step % 4 === 2) {
      this.synthShime(t, 0.06, 0.5);
    }

    // 和風ドライブベース（Dマイナーペンタトニック）
    const bassPats = [
      38, 38, 50, 38, 41, 38, 43, 45,
      38, 38, 50, 38, 46, 45, 43, 41,
      38, 38, 50, 38, 41, 38, 43, 45,
      46, 46, 45, 45, 43, 43, 41, 40
    ];
    const bNote = bassPats[step];
    if (bNote > 0) {
      this.synthBass(t, mtof(bNote), 0.11, 'sawtooth', 900, 0.6);
    }

    // 篠笛（ピーヒャララ・和音階メロディ）
    // 音階: D5(74), F5(77), G5(79), A5(81), Bb5(82), C6(84), D6(86)
    const fuePats = [
      74, 0, 77, 79, 81, 0, 81, 82,
      81, 79, 77, 79, 74, 0, 77, 79,
      81, 0, 86, 0, 84, 82, 81, 79,
      82, 81, 79, 77, 79, 77, 74, 0
    ];
    const fNote = fuePats[step];
    if (fNote > 0) {
      this.synthShinobue(t, mtof(fNote), 0.16, 0.35);
    }
  }

  // ------------------------------------------------------------
  // 4. Cyber Itoshima（九大サイバーテクノ）
  // ------------------------------------------------------------
  scheduleCyber(step, t) {
    // 909風タイトキック（4つ打ち）
    if (step % 4 === 0) {
      this.synthKick(t, 160, 48, 0.18, 0.8);
    }
    // オープンハイハット（裏打ち）
    if (step % 4 === 2) {
      this.synthHiHat(t, true, 0.18, 0.5);
    } else if (step % 2 === 1) {
      this.synthHiHat(t, false, 0.04, 0.3);
    }
    // クラップ
    if (step % 8 === 4) {
      this.synthSnare(t, 0.14, 0.55);
    }

    // アシッドベース（TB-303風レゾナンススイープ）
    const acidPats = [
      36, 36, 48, 36, 39, 36, 41, 42,
      36, 48, 36, 39, 42, 41, 39, 38,
      34, 34, 46, 34, 37, 34, 39, 41,
      36, 36, 48, 51, 48, 46, 42, 39
    ];
    const aNote = acidPats[step];
    if (aNote > 0) {
      const cut = 500 + Math.sin(step * 0.45) * 800 + (step % 4 === 0 ? 900 : 0);
      this.synthAcidBass(t, mtof(aNote), 0.13, cut, 0.62);
    }

    // サイバーアルペジオ（九大の未来科学シーケンス）
    const arpPats = [
      60, 63, 67, 70, 72, 70, 67, 63,
      60, 65, 68, 72, 75, 72, 68, 65,
      58, 62, 65, 70, 74, 70, 65, 62,
      60, 67, 72, 75, 79, 75, 72, 67
    ];
    const arpNote = arpPats[step];
    if (arpNote > 0) {
      this.synthLead(t, mtof(arpNote), 0.08, 'sawtooth', 3000, 0.2);
    }
  }

  // ============================================================
  // 合成楽器プリミティブ（BGM用）
  // ============================================================
  synthKick(t, startF, endF, dur, vol) {
    if (!this.ac || !this.bgmGain) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(startF, t);
    o.frequency.exponentialRampToValueAtTime(endF, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  synthTaiko(t, startF, endF, dur, vol) {
    if (!this.ac || !this.bgmGain) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(startF, t);
    o.frequency.exponentialRampToValueAtTime(endF, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur + 0.05);

    // ドンというアタックノイズ
    if (this.noiseBuf) {
      const s = this.ac.createBufferSource(), ng = this.ac.createGain(), f = this.ac.createBiquadFilter();
      s.buffer = this.noiseBuf; f.type = 'lowpass'; f.frequency.value = 350;
      ng.gain.setValueAtTime(vol * 0.6, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      s.connect(f); f.connect(ng); ng.connect(this.bgmGain);
      s.start(t);
    }
  }

  synthShime(t, dur, vol) {
    if (!this.ac || !this.bgmGain) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(920, t);
    o.frequency.exponentialRampToValueAtTime(450, t + dur);
    g.gain.setValueAtTime(vol * 0.45, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur);
  }

  synthSnare(t, dur, vol) {
    if (!this.ac || !this.bgmGain || !this.noiseBuf) return;
    const s = this.ac.createBufferSource(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    s.buffer = this.noiseBuf; f.type = 'bandpass'; f.frequency.value = 1400; f.Q.value = 1.2;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.bgmGain);
    s.start(t);

    const o = this.ac.createOscillator(), og = this.ac.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(70, t + dur * 0.6);
    og.gain.setValueAtTime(vol * 0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.6);
    o.connect(og); og.connect(this.bgmGain);
    o.start(t); o.stop(t + dur * 0.65);
  }

  synthHiHat(t, isOpen, dur, vol) {
    if (!this.ac || !this.bgmGain || !this.noiseBuf) return;
    const s = this.ac.createBufferSource(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    s.buffer = this.noiseBuf; f.type = 'highpass'; f.frequency.value = isOpen ? 6000 : 8500;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.bgmGain);
    s.start(t);
  }

  synthBass(t, freq, dur, type, filterF, vol) {
    if (!this.ac || !this.bgmGain || freq <= 0) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    o.type = type; o.frequency.value = freq;
    f.type = 'lowpass'; f.frequency.setValueAtTime(filterF, t); f.frequency.exponentialRampToValueAtTime(120, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  synthAcidBass(t, freq, dur, filterF, vol) {
    if (!this.ac || !this.bgmGain || freq <= 0) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.value = freq;
    f.type = 'lowpass'; f.Q.value = 8.5; // TB-303風高レゾナンス
    f.frequency.setValueAtTime(filterF * 2.2, t);
    f.frequency.exponentialRampToValueAtTime(filterF * 0.35, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  synthLead(t, freq, dur, type, filterF, vol) {
    if (!this.ac || !this.bgmGain || freq <= 0) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    o.type = type; o.frequency.value = freq;
    f.type = 'lowpass'; f.frequency.setValueAtTime(filterF, t);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  synthShinobue(t, freq, dur, vol) {
    if (!this.ac || !this.bgmGain || freq <= 0) return;
    const o = this.ac.createOscillator(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    o.type = 'sine';
    // 篠笛特有のピッチゆらぎ
    o.frequency.setValueAtTime(freq * 0.97, t);
    o.frequency.linearRampToValueAtTime(freq, t + 0.03);
    f.type = 'bandpass'; f.frequency.value = freq * 1.5; f.Q.value = 2.0;
    g.gain.setValueAtTime(vol * 0.4, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  // ============================================================
  // 効果音（SE）コレクション（すべて sfxGain 経由）
  // ============================================================
  beep(freq = 880, dur = 0.15) {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime, o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + dur);
  }

  beepGo() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    [1046.5, 1318.5, 1567.98].forEach((f) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.28, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t); o.stop(t + 0.85);
    });
  }

  itemBox() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.2, t + i * 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.05 + 0.18);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.05); o.stop(t + i * 0.05 + 0.2);
    });
  }

  itemGet() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime, o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'square'; o.frequency.setValueAtTime(880, t); o.frequency.exponentialRampToValueAtTime(1760, t + 0.12);
    g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + 0.28);
  }

  throw() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime, o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(320, t); o.frequency.exponentialRampToValueAtTime(800, t + 0.12);
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + 0.2);
  }

  cluck() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const notes = [
      { f: 587, d: 0.12 }, { f: 659, d: 0.15 }, { f: 523, d: 0.1 }, { f: 784, d: 0.45 }
    ];
    let acc = 0;
    notes.forEach((n) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(n.f, t + acc);
      o.frequency.linearRampToValueAtTime(n.f * 1.15, t + acc + n.d);
      g.gain.setValueAtTime(0.2, t + acc);
      g.gain.exponentialRampToValueAtTime(0.001, t + acc + n.d);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + acc); o.stop(t + acc + n.d);
      acc += n.d * 0.9;
    });
  }

  hit() {
    if (!this.ac || !this.sfxGain || !this.noiseBuf) return;
    const t = this.ac.currentTime;
    const s = this.ac.createBufferSource(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    s.buffer = this.noiseBuf; f.type = 'bandpass'; f.frequency.value = 1200;
    g.gain.setValueAtTime(0.4, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    s.connect(f); f.connect(g); g.connect(this.sfxGain);
    s.start(t);
  }

  boost() {
    if (!this.ac || !this.sfxGain || !this.noiseBuf) return;
    const t = this.ac.currentTime;
    const s = this.ac.createBufferSource(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
    s.buffer = this.noiseBuf; f.type = 'lowpass'; f.frequency.setValueAtTime(800, t); f.frequency.linearRampToValueAtTime(2400, t + 0.4);
    g.gain.setValueAtTime(0.45, t); g.gain.exponentialRampToValueAtTime(0.01, t + 0.8);
    s.connect(f); f.connect(g); g.connect(this.sfxGain);
    s.start(t);
  }

  star() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const melody = [659, 659, 659, 784, 880, 784, 880, 1046];
    melody.forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.2, t + i * 0.1); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.1 + 0.12);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.1); o.stop(t + i * 0.1 + 0.14);
    });
  }

  lap(isFinal) {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const freqs = isFinal ? [880, 1108, 1318, 1760] : [587, 880, 1174];
    freqs.forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.28, t + i * 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.35);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.08); o.stop(t + i * 0.08 + 0.4);
    });
  }

  cheer() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const ffan = [523, 659, 784, 1046, 784, 1046];
    ffan.forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.3, t + i * 0.14); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.14 + 0.45);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.14); o.stop(t + i * 0.14 + 0.5);
    });
  }

  giant() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    [130.81, 196.0, 261.63, 392.0, 523.25].forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sawtooth'; o.frequency.value = f;
      g.gain.setValueAtTime(0.25, t + i * 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.05 + 0.5);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.05); o.stop(t + i * 0.05 + 0.55);
    });
  }

  yamakasa() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const melody = [880, 1046, 1175, 1318, 1568, 1760, 1568, 1760];
    melody.forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(f, t + i * 0.06);
      o.frequency.linearRampToValueAtTime(f * 1.08, t + i * 0.06 + 0.07);
      g.gain.setValueAtTime(0.25, t + i * 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.06 + 0.11);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.06); o.stop(t + i * 0.06 + 0.13);
    });
    const oD = this.ac.createOscillator(), gD = this.ac.createGain();
    oD.type = 'sine'; oD.frequency.setValueAtTime(140, t);
    oD.frequency.exponentialRampToValueAtTime(45, t + 0.35);
    gD.gain.setValueAtTime(0.4, t); gD.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    oD.connect(gD); gD.connect(this.sfxGain);
    oD.start(t); oD.stop(t + 0.45);
  }

  // あまおうスリップ（ツルッと滑るカートゥーンホイッスル）
  amaouSlip() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(400, t);
    o.frequency.exponentialRampToValueAtTime(1100, t + 0.16);
    o.frequency.exponentialRampToValueAtTime(260, t + 0.38);
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + 0.45);
  }

  // 玄界灘のイカ（イカ墨ブシュッ＆泡スプラッシュ）
  squidInk() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    // 噴射ノイズ
    const bufLen = Math.floor(this.ac.sampleRate * 0.35);
    const buf = this.ac.createBuffer(1, bufLen, this.ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufLen * 0.4));
    const src = this.ac.createBufferSource(); src.buffer = buf;
    const filt = this.ac.createBiquadFilter(); filt.type = 'lowpass';
    filt.frequency.setValueAtTime(1600, t);
    filt.frequency.exponentialRampToValueAtTime(300, t + 0.32);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(filt); filt.connect(g); g.connect(this.sfxGain);
    src.start(t); src.stop(t + 0.38);

    // 泡ポップ音
    [320, 480, 260].forEach((f, i) => {
      const ob = this.ac.createOscillator(), gb = this.ac.createGain();
      ob.type = 'sine'; ob.frequency.setValueAtTime(f, t + i * 0.08);
      ob.frequency.exponentialRampToValueAtTime(f * 1.5, t + i * 0.08 + 0.08);
      gb.gain.setValueAtTime(0.18, t + i * 0.08);
      gb.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.1);
      ob.connect(gb); gb.connect(this.sfxGain);
      ob.start(t + i * 0.08); ob.stop(t + i * 0.08 + 0.12);
    });
  }

  // 糸島豚（力強い突進ブヒッ＆タックルダッシュ）
  porkDash() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    // 豚の鳴き声ピッチモジュレーション
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(180, t);
    o.frequency.linearRampToValueAtTime(260, t + 0.08);
    o.frequency.linearRampToValueAtTime(150, t + 0.22);
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + 0.32);

    // 突進ロケット加速音
    const ob = this.ac.createOscillator(), gb = this.ac.createGain();
    ob.type = 'triangle';
    ob.frequency.setValueAtTime(120, t + 0.05);
    ob.frequency.exponentialRampToValueAtTime(420, t + 0.35);
    gb.gain.setValueAtTime(0.28, t + 0.05);
    gb.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    ob.connect(gb); gb.connect(this.sfxGain);
    ob.start(t + 0.05); ob.stop(t + 0.52);
  }

  // カキ小屋炭火（ジュウジュウと爆ぜる炭火・火の粉）
  charcoalSizzle() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const bufLen = Math.floor(this.ac.sampleRate * 0.45);
    const buf = this.ac.createBuffer(1, bufLen, this.ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
    const src = this.ac.createBufferSource(); src.buffer = buf;
    const filt = this.ac.createBiquadFilter(); filt.type = 'bandpass';
    filt.frequency.setValueAtTime(2800, t);
    filt.Q.setValueAtTime(4.0, t);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    src.connect(filt); filt.connect(g); g.connect(this.sfxGain);
    src.start(t); src.stop(t + 0.48);
  }

  // 夫婦岩ミニ（ドシン！重い岩の投下・衝突音）
  rockThud() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(35, t + 0.28);
    g.gain.setValueAtTime(0.45, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + 0.38);
  }

  // 伊都菜彩 野菜セット（シャキッと回復＆爽やかチャイム）
  vegeCrunch() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    // シャキッと心地よい歯ごたえ音
    const bufLen = Math.floor(this.ac.sampleRate * 0.12);
    const buf = this.ac.createBuffer(1, bufLen, this.ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
    const src = this.ac.createBufferSource(); src.buffer = buf;
    const filt = this.ac.createBiquadFilter(); filt.type = 'highpass'; filt.frequency.value = 1800;
    const g = this.ac.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    src.connect(filt); filt.connect(g); g.connect(this.sfxGain);
    src.start(t); src.stop(t + 0.14);

    // リフレッシュ・回復アルペジオチャイム
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = this.ac.createOscillator(), go = this.ac.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(f, t + 0.04 + i * 0.05);
      go.gain.setValueAtTime(0.22, t + 0.04 + i * 0.05);
      go.gain.exponentialRampToValueAtTime(0.001, t + 0.04 + i * 0.05 + 0.3);
      o.connect(go); go.connect(this.sfxGain);
      o.start(t + 0.04 + i * 0.05); o.stop(t + 0.04 + i * 0.05 + 0.35);
    });
  }

  trainHorn() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    [311.13, 370.0, 466.16].forEach((f) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sawtooth'; o.frequency.value = f;
      g.gain.setValueAtTime(0.25, t);
      g.gain.linearRampToValueAtTime(0.28, t + 0.3);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t); o.stop(t + 0.95);
    });
  }

  crossingChime() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    [784, 740].forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.18, t + i * 0.28);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.28 + 0.22);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.28); o.stop(t + i * 0.28 + 0.25);
    });
  }

  titleStart() {
    if (!this.ac || !this.sfxGain) return;
    const t = this.ac.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.24, t + i * 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.05 + 0.35);
      o.connect(g); g.connect(this.sfxGain);
      o.start(t + i * 0.05); o.stop(t + i * 0.05 + 0.4);
    });
    if (this.noiseBuf) {
      const s = this.ac.createBufferSource(), g = this.ac.createGain(), f = this.ac.createBiquadFilter();
      s.buffer = this.noiseBuf; f.type = 'lowpass';
      f.frequency.setValueAtTime(350, t); f.frequency.linearRampToValueAtTime(1600, t + 0.28);
      g.gain.setValueAtTime(0.38, t); g.gain.exponentialRampToValueAtTime(0.01, t + 0.55);
      s.connect(f); f.connect(g); g.connect(this.sfxGain);
      s.start(t);
    }
  }
}
