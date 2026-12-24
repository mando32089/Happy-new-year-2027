import test from 'node:test';
import assert from 'node:assert/strict';
import {
  biquadMagnitudeDb,
  calculateAntiClipTrimDb,
  clampFinite,
  combinedParametricDb,
  crossoverMagnitudeDb,
  dbToLinear,
  decodePresetPayload,
  encodePresetPayload,
  formatDb,
  formatFreq,
  formatTime,
  freqToNorm,
  linearToDb,
  msToCm,
  normToFreq,
  resampleCurve,
} from './dspMath';
import { BUILTIN_PRESETS, createDefaultProfile, EQ_FREQUENCIES } from './presets';
import { buildNativeSystemEqPayload } from './nativeSystemEq';

test('clampFinite prevents NaN, Infinity, and out-of-range values', () => {
  assert.equal(clampFinite(NaN, -15, 15, 0), 0);
  assert.equal(clampFinite(Infinity, -15, 15, 0), 0);
  assert.equal(clampFinite(-Infinity, -15, 15, 0), 0);
  assert.equal(clampFinite(25, -15, 15, 0), 15);
  assert.equal(clampFinite(-42, -15, 15, 0), -15);
  assert.equal(clampFinite(4.5, -15, 15, 0), 4.5);
});

test('dB and linear conversions round-trip accurately', () => {
  assert.equal(Math.abs(dbToLinear(0) - 1) < 1e-6, true);
  assert.equal(Math.abs(linearToDb(dbToLinear(-6)) - -6) < 0.01, true);
  assert.equal(linearToDb(0), -96);
  assert.equal(linearToDb(-5), -96);
});

test('frequency logarithmic mapping round-trips smoothly', () => {
  assert.equal(Math.abs(freqToNorm(20)) < 1e-6, true);
  assert.equal(Math.abs(freqToNorm(20000) - 1) < 1e-6, true);
  assert.equal(Math.abs(normToFreq(freqToNorm(1000)) - 1000) < 1, true);
  assert.equal(Math.abs(normToFreq(freqToNorm(80)) - 80) < 0.5, true);
});

test('biquadMagnitudeDb gives accurate boost/cut for Peak and Shelves', () => {
  const peakBoost = biquadMagnitudeDb(1000, { freq: 1000, gain: 6, q: 1.5, type: 'PEAK' });
  assert.equal(peakBoost > 5.5 && peakBoost < 6.5, true);

  const peakFar = biquadMagnitudeDb(60, { freq: 1000, gain: 6, q: 1.5, type: 'PEAK' });
  assert.equal(Math.abs(peakFar) < 0.5, true);

  const loShelf = biquadMagnitudeDb(40, { freq: 120, gain: 6, q: 0.7, type: 'LO SHELF' });
  assert.equal(loShelf > 4.5, true);

  const notch = biquadMagnitudeDb(1000, { freq: 1000, gain: 0, q: 4, type: 'NOTCH' });
  assert.equal(notch < -20, true);
});

test('combinedParametricDb ignores disabled points', () => {
  const res = combinedParametricDb(1000, [
    { id: 1, freq: 1000, gain: 10, q: 1, type: 'PEAK', enabled: false },
  ]);
  assert.equal(res, 0);
});

test('crossoverMagnitudeDb attenuates out-of-band frequencies', () => {
  const xov = {
    subsonicOn: false,
    subsonicHz: 25,
    highPassOn: true,
    highPassHz: 100,
    highPassSlope: 24 as const,
    lowPassOn: true,
    lowPassHz: 10000,
    lowPassSlope: 24 as const,
    sendOn: true,
    sendPct: 100,
  };
  assert.equal(crossoverMagnitudeDb(1000, xov) > -0.5, true);
  assert.equal(crossoverMagnitudeDb(30, xov) < -18, true);
  assert.equal(crossoverMagnitudeDb(18000, xov) < -10, true);
});

test('EQ_FREQUENCIES has exact band counts for all 7 modes', () => {
  for (const count of [5, 10, 15, 30, 35, 45, 60] as const) {
    assert.equal(EQ_FREQUENCIES[count].length, count);
  }
});

test('resampleCurve scales between 30 and 5/60 bands cleanly', () => {
  const flat = new Array(30).fill(3);
  assert.equal(resampleCurve(flat, 5).length, 5);
  assert.equal(resampleCurve(flat, 5)[2], 3);
  assert.equal(resampleCurve(flat, 60).length, 60);
  assert.equal(resampleCurve([], 10).length, 10);
});

test('anti-clip trim compensates positive boost and returns 0 when off', () => {
  const p = createDefaultProfile();
  assert.equal(calculateAntiClipTrimDb(p, false), 0);
  assert.equal(calculateAntiClipTrimDb(p, true) < -2, true);
});

test('preset payload encode/decode round-trip and security validation', () => {
  const src = BUILTIN_PRESETS[0];
  const code = encodePresetPayload(src);
  const decoded = decodePresetPayload(code);
  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.equal(decoded.preset.name, src.name);
    assert.equal(decoded.preset.bands30.length, 30);
  }

  // Reject empty
  assert.equal(decodePresetPayload('   ').ok, false);
  // Reject invalid JSON
  assert.equal(decodePresetPayload('{broken').ok, false);
  // Reject prototype pollution
  assert.equal(decodePresetPayload('{"__proto__":{},"name":"Bad","bands30":[0,0,0,0,0]}').ok, false);
  // Reject missing bands30
  assert.equal(decodePresetPayload('{"name":"NoBands"}').ok, false);
});

test('formatting helpers handle edge values safely', () => {
  assert.equal(formatFreq(80), '80');
  assert.equal(formatFreq(1000), '1.0k');
  assert.equal(formatFreq(16000), '16k');
  assert.equal(formatDb(0), '+0.0');
  assert.equal(formatDb(4.2), '+4.2');
  assert.equal(formatDb(-3.5), '-3.5');
  assert.equal(formatTime(125), '2:05');
  assert.equal(formatTime(NaN), '-:--');
  assert.equal(msToCm(1), 34.3);
});

test('buildNativeSystemEqPayload produces clamped 10-band Android DSP values', () => {
  const p = createDefaultProfile();
  p.mix.lowTrimDb = 6;
  p.mix.highTrimDb = -3;
  p.mix.main = 0;
  p.fx.bassBoostOn = true;
  p.fx.bassBoostPct = 80;
  p.spa.surroundOn = true;
  p.spa.surroundPct = 50;

  const payload = buildNativeSystemEqPayload(true, false, p, true);
  assert.equal(payload.enabled, true);
  assert.equal(payload.bands10Db.length, 10);
  assert.equal(payload.bands10Db.every((v) => v >= -15 && v <= 15), true);
  assert.equal(payload.preGainDb, -18);
  assert.equal(payload.bassStrength > 0 && payload.bassStrength <= 1000, true);
  assert.equal(payload.virtualizerStrength > 0 && payload.virtualizerStrength <= 1000, true);
  assert.equal(payload.limiterEnabled, true);

  const bypass = buildNativeSystemEqPayload(false, false, p, false);
  assert.equal(bypass.enabled, false);
});

