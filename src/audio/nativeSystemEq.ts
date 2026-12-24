import { DspProfile } from '../types/dsp';
import { clampFinite, resampleCurve } from './dspMath';

export interface NativeSystemEqPayload {
  enabled: boolean;
  bands10Db: number[];
  preGainDb: number;
  bassStrength: number; // 0..1000
  virtualizerStrength: number; // 0..1000
  loudnessMb: number; // 0..1200
  limiterEnabled: boolean;
  limiterThresholdDb: number; // -12..0
  mbcEnabled: boolean;
}

export interface NativeSystemEqStatus {
  running: boolean;
  enabled: boolean;
  mode: string;
  activeSessions: number;
  lastError: string;
  sessionPackages: string[];
  ok?: boolean;
  error?: string;
}

interface CapacitorSystemEqPlugin {
  isSupported(): Promise<{
    supported: boolean;
    apiLevel: number;
    deviceModel: string;
    hasDynamicsProcessing: boolean;
  }>;
  getStatus(): Promise<NativeSystemEqStatus>;
  start(): Promise<NativeSystemEqStatus>;
  stop(): Promise<NativeSystemEqStatus>;
  applySettings(payload: NativeSystemEqPayload): Promise<NativeSystemEqStatus>;
  openAppSettings(): Promise<{ ok: boolean; error?: string }>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    SystemEq?: CapacitorSystemEqPlugin;
  };
}

function getSystemEqPlugin(): CapacitorSystemEqPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  if (cap.getPlatform?.() !== 'android') return null;
  return cap.Plugins?.SystemEq ?? null;
}

export function isNativeAndroidEqAvailable(): boolean {
  return getSystemEqPlugin() !== null;
}

/**
 * Pure converter: transforms EQ Master PRO DspProfile into Android
 * DynamicsProcessing / Equalizer / BassBoost / Virtualizer / LoudnessEnhancer values.
 */
export function buildNativeSystemEqPayload(
  dspOn: boolean,
  superDspOn: boolean,
  profile: DspProfile,
  antiClipOn: boolean,
): NativeSystemEqPayload {
  const count = profile.eq.activeBandCount;
  const srcL = profile.eq.bandsL[count] ?? [];
  const srcR = profile.eq.bandsR[count] ?? [];
  const avgSrc = srcL.map((v, i) => (v + (srcR[i] ?? v)) * 0.5);
  const resampled = resampleCurve(avgSrc, 10);

  const eqSend = profile.eq.enabled ? clampFinite(profile.mix.graphic / 100, 0, 2, 1) : 0;
  const lowTrim = clampFinite(profile.mix.lowTrimDb, -12, 12, 0);
  const midTrim = clampFinite(profile.mix.midTrimDb, -12, 12, 0);
  const highTrim = clampFinite(profile.mix.highTrimDb, -12, 12, 0);
  const subBoost = profile.fx.subBassOn ? clampFinite(profile.fx.subBassDb, 0, 12, 0) : 0;
  const punchBoost = profile.fx.bassPunchOn ? clampFinite(profile.fx.bassPunchDb, 0, 12, 0) : 0;
  const contour = profile.fx.contourOn ? clampFinite(profile.fx.contourPct / 100, 0, 1, 0) : 0;
  const vocal = profile.fx.vocalOn ? clampFinite(profile.fx.vocalPct / 100, 0, 1, 0) : 0;

  // 10-band ISO centers: 31, 63, 125, 250, 500, 1k, 2k, 4k, 8k, 16k
  const bands10Db = resampled.map((raw, i) => {
    let db = raw * eqSend;

    // Tone trim weighting
    if (i <= 2) db += lowTrim * (i === 0 ? 0.9 : i === 1 ? 1.0 : 0.7);
    else if (i <= 6) db += midTrim * 0.85;
    else db += highTrim * (i === 7 ? 0.8 : 1.0);

    // FX shaping
    if (i === 0) db += subBoost * 0.65;
    if (i === 1) db += punchBoost * 0.55;
    if (contour > 0) {
      if (i <= 1 || i >= 8) db += contour * 3.5;
      else if (i >= 4 && i <= 5) db -= contour * 2.0;
    }
    if (vocal > 0 && (i === 5 || i === 6)) {
      db += vocal * 3.2;
    }

    // Room/Ear calibration curves
    if (profile.autoTuneActive && profile.autoTuneCurve[i] !== undefined) {
      db += profile.autoTuneCurve[i] * (profile.mix.auto / 100);
    }
    if (profile.earTuneCurve[i] !== undefined) {
      db += profile.earTuneCurve[i] * (profile.mix.ear / 100);
    }

    return Math.round(clampFinite(db, -15, 15, 0) * 10) / 10;
  });

  // Main / Master / Preamp mapping
  const mainRatio = clampFinite(profile.mix.main / 100, 0, 3, 1);
  const masterMult = clampFinite(profile.mix.master, 0, 2, 1);
  const preampDb = clampFinite(profile.mix.preampDb, -18, 12, 0);
  const gainAllDb = clampFinite(profile.dyn.gainAllDb, -12, 12, 0);

  let preGainDb = preampDb + gainAllDb;
  if (mainRatio < 0.01 || masterMult < 0.01) {
    preGainDb = -18;
  } else {
    preGainDb += Math.log10(Math.max(0.1, mainRatio * masterMult)) * 12;
  }
  if (antiClipOn) {
    const maxPos = Math.max(0, ...bands10Db);
    preGainDb -= Math.min(8, maxPos * 0.45);
  }
  preGainDb = Math.round(clampFinite(preGainDb, -18, 12, 0) * 10) / 10;

  // BassBoost strength (0..1000)
  const rawBass =
    (profile.fx.bassBoostOn ? profile.fx.bassBoostPct * 7 : 0) +
    (profile.fx.bassPunchOn ? Math.max(0, profile.fx.bassPunchDb) * 35 : 0) +
    (superDspOn ? 180 : 0);
  const bassStrength = Math.round(clampFinite(rawBass, 0, 1000, 0));

  // Virtualizer strength (0..1000)
  const rawVirt =
    (profile.spa.surroundOn ? profile.spa.surroundPct * 8.5 : 0) +
    (profile.party.mode8dOn ? 250 : 0);
  const virtualizerStrength = Math.round(clampFinite(rawVirt, 0, 1000, 0));

  // LoudnessEnhancer gain in millibels (0..1200)
  const rawLoud =
    (profile.fx.loudnessOn ? Math.max(0, profile.fx.loudnessDb) * 80 : 0) +
    (mainRatio > 1 ? (mainRatio - 1) * 350 : 0) +
    (superDspOn ? 200 : 0);
  const loudnessMb = Math.round(clampFinite(rawLoud, 0, 1200, 0));

  return {
    enabled: Boolean(dspOn),
    bands10Db,
    preGainDb,
    bassStrength,
    virtualizerStrength,
    loudnessMb,
    limiterEnabled: Boolean(profile.dyn.limiterOn || antiClipOn),
    limiterThresholdDb: clampFinite(profile.dyn.limiterCeilingDb, -12, 0, -1),
    mbcEnabled: Boolean(profile.dyn.compOn || superDspOn),
  };
}

export async function startNativeSystemEq(): Promise<NativeSystemEqStatus> {
  const plugin = getSystemEqPlugin();
  if (!plugin) {
    return {
      ok: false,
      running: false,
      enabled: false,
      mode: 'WEB_UNSUPPORTED',
      activeSessions: 0,
      lastError: 'Not running inside Android APK',
      sessionPackages: [],
      error: 'ฟีเจอร์ดักเสียงเบื้องหลังใช้ได้เฉพาะบนแอป Android APK เท่านั้นครับ',
    };
  }
  return plugin.start();
}

export async function stopNativeSystemEq(): Promise<NativeSystemEqStatus> {
  const plugin = getSystemEqPlugin();
  if (!plugin) {
    return {
      ok: false,
      running: false,
      enabled: false,
      mode: 'IDLE',
      activeSessions: 0,
      lastError: '',
      sessionPackages: [],
    };
  }
  return plugin.stop();
}

export async function getNativeSystemEqStatus(): Promise<NativeSystemEqStatus | null> {
  const plugin = getSystemEqPlugin();
  if (!plugin) return null;
  try {
    return await plugin.getStatus();
  } catch {
    return null;
  }
}

export async function syncNativeSystemEqSettings(
  dspOn: boolean,
  superDspOn: boolean,
  profile: DspProfile,
  antiClipOn: boolean,
): Promise<void> {
  const plugin = getSystemEqPlugin();
  if (!plugin) return;
  try {
    const payload = buildNativeSystemEqPayload(dspOn, superDspOn, profile, antiClipOn);
    await plugin.applySettings(payload);
  } catch {
    // Ignore transient bridge errors when service is stopped
  }
}

export async function openAndroidAppSettings(): Promise<boolean> {
  const plugin = getSystemEqPlugin();
  if (!plugin) return false;
  try {
    const res = await plugin.openAppSettings();
    return Boolean(res.ok);
  } catch {
    return false;
  }
}
