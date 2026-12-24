import React from 'react';
import { FxState } from '../../types/dsp';
import { formatDb } from '../../audio/dspMath';
import { AccentColor, LedDot, RotaryKnob, ScrewCorners } from '../HardwareControls';

interface FxScreenProps {
  fx: FxState;
  locked: boolean;
  onUpdateFx: (patch: Partial<FxState>) => void;
}

interface FxCardDef {
  title: string;
  subtitle: string;
  color: AccentColor;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  bipolar?: boolean;
  on: boolean;
  onKey: keyof FxState;
  valKey: keyof FxState;
  display: (v: number) => string;
}

export function FxScreen({ fx, locked, onUpdateFx }: FxScreenProps) {
  const cards: FxCardDef[] = [
    {
      title: 'SUB BASS',
      subtitle: 'เบสลึกต่ำกว่า 55 Hz',
      color: 'amber',
      value: fx.subBassDb,
      min: -12,
      max: 12,
      step: 0.5,
      defaultValue: 0,
      on: fx.subBassOn,
      onKey: 'subBassOn',
      valKey: 'subBassDb',
      display: (v) => `${formatDb(v)} dB`,
    },
    {
      title: 'BASS PUNCH',
      subtitle: 'ย่านกระเดื่อง 90 Hz',
      color: 'amber',
      value: fx.bassPunchDb,
      min: -12,
      max: 12,
      step: 0.5,
      defaultValue: 0,
      on: fx.bassPunchOn,
      onKey: 'bassPunchOn',
      valKey: 'bassPunchDb',
      display: (v) => `${formatDb(v)} dB`,
    },
    {
      title: 'BASS BOOST',
      subtitle: 'ตัวบูสต์เบสของระบบ',
      color: 'red',
      value: fx.bassBoostPct,
      min: 0,
      max: 100,
      step: 1,
      defaultValue: 40,
      on: fx.bassBoostOn,
      onKey: 'bassBoostOn',
      valKey: 'bassBoostPct',
      display: (v) => `${Math.round(v)}%`,
    },
    {
      title: 'CONTOUR',
      subtitle: 'เปิดเบาแล้วยังแน่น',
      color: 'purple',
      value: fx.contourPct,
      min: 0,
      max: 100,
      step: 1,
      defaultValue: 0,
      on: fx.contourOn,
      onKey: 'contourOn',
      valKey: 'contourPct',
      display: (v) => `${Math.round(v)}%`,
    },
    {
      title: 'LOUDNESS +',
      subtitle: 'ดังขึ้น ระวังเสียงแตก',
      color: 'pink',
      value: fx.loudnessDb,
      min: 0,
      max: 9,
      step: 0.5,
      defaultValue: 3,
      on: fx.loudnessOn,
      onKey: 'loudnessOn',
      valKey: 'loudnessDb',
      display: (v) => `${formatDb(v)} dB`,
    },
    {
      title: 'TONE',
      subtitle: 'นุ่มอุ่น ◄ ► สว่างใส',
      color: 'amber',
      value: fx.toneVal,
      min: -10,
      max: 10,
      step: 0.5,
      defaultValue: 0,
      bipolar: true,
      on: fx.toneOn,
      onKey: 'toneOn',
      valKey: 'toneVal',
      display: (v) => (Math.abs(v) < 0.25 ? 'FLAT' : v < 0 ? `WARM ${v.toFixed(1)}` : `BRIGHT +${v.toFixed(1)}`),
    },
    {
      title: 'VOCAL',
      subtitle: 'เสียงร้องเด่นขึ้น',
      color: 'cyan',
      value: fx.vocalPct,
      min: 0,
      max: 100,
      step: 1,
      defaultValue: 0,
      on: fx.vocalOn,
      onKey: 'vocalOn',
      valKey: 'vocalPct',
      display: (v) => `${Math.round(v)}%`,
    },
  ];

  return (
    <div className="min-h-full p-2 pb-4 flex items-stretch gap-2 overflow-x-auto hw-scroll">
      {cards.map((c) => (
        <div
          key={c.title}
          className="hw-panel relative rounded-xl flex-1 min-w-[140px] px-3 pt-3.5 pb-2.5 flex flex-col items-center justify-between"
        >
          <ScrewCorners />
          <div className="font-display font-bold text-xs tracking-wider text-cyan-300 text-center">
            {c.title}
          </div>

          <div className="flex-1 flex items-center justify-center my-1.5">
            <RotaryKnob
              value={c.value}
              min={c.min}
              max={c.max}
              step={c.step}
              defaultValue={c.defaultValue}
              bipolar={c.bipolar}
              size={96}
              color={c.color}
              label={c.title}
              disabled={locked}
              onChange={(val) => onUpdateFx({ [c.valKey]: val })}
            />
          </div>

          <div className="text-center mb-2">
            <div className="font-mono-tech text-sm font-bold text-slate-100">
              {c.display(c.value)}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 whitespace-nowrap">
              {c.subtitle}
            </div>
          </div>

          <button
            type="button"
            disabled={locked}
            aria-pressed={c.on}
            onClick={() => onUpdateFx({ [c.onKey]: !c.on })}
            className={`hw-btn w-full h-10 rounded-lg flex items-center justify-center gap-2 text-xs font-bold cursor-pointer disabled:opacity-45 ${
              c.on ? 'hw-btn-active-amber text-amber-200' : 'text-slate-200'
            }`}
          >
            <LedDot on={c.on} color="amber" />
            <span>เปิด</span>
          </button>
        </div>
      ))}
    </div>
  );
}
