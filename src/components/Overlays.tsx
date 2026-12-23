import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { MeterSnapshot, OutputDeviceId } from '../types/dsp';
import { ROOM_TUNE_FREQS, formatFreq } from '../audio/dspMath';
import { LedDot } from './HardwareControls';

export function SavePresetModal({
  open,
  defaultName,
  onClose,
  onSave,
}: {
  open: boolean;
  defaultName: string;
  onClose: () => void;
  onSave: (name: string, subtitle: string) => void;
}) {
  const [name, setName] = useState(defaultName);
  const [subtitle, setSubtitle] = useState('พรีเซ็ตของฉัน');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setSubtitle('พรีเซ็ตของฉัน');
      setErr('');
    }
  }, [open, defaultName]);

  if (!open) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErr('กรุณาตั้งชื่อพรีเซ็ต');
      return;
    }
    onSave(name.trim(), subtitle.trim() || 'พรีเซ็ตของฉัน');
    setErr('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="บันทึกพรีเซ็ต">
      <form onSubmit={submit} className="hw-panel rounded-xl w-full max-w-md p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-base text-amber-400">บันทึกพรีเซ็ตใหม่</h2>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          ชื่อพรีเซ็ต
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            className="hw-panel-deep rounded-lg px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
            autoFocus
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          คำอธิบายสั้นๆ
          <input
            type="text"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            maxLength={60}
            className="hw-panel-deep rounded-lg px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
          />
        </label>
        {err && <div className="text-xs text-rose-400">{err}</div>}
        <div className="flex justify-end gap-2 mt-2">
          <button type="button" onClick={onClose} className="hw-btn rounded-lg px-4 h-10 text-xs font-bold text-slate-200 cursor-pointer">
            ยกเลิก
          </button>
          <button type="submit" className="hw-btn hw-btn-active-cyan rounded-lg px-5 h-10 text-xs font-bold text-cyan-200 cursor-pointer">
            บันทึก
          </button>
        </div>
      </form>
    </div>
  );
}

const OUTPUT_DEVICES: Array<{ id: OutputDeviceId; label: string; desc: string }> = [
  { id: 'PHONE_SPEAKER', label: 'ลำโพงเครื่อง (Phone Speaker)', desc: 'โปรไฟล์เสียงสำหรับลำโพงขนาดเล็ก' },
  { id: 'BLUETOOTH', label: 'ลำโพงบลูทูธ (Bluetooth)', desc: 'จำค่า EQ แยกเฉพาะลำโพงบลูทูธ' },
  { id: 'USB_DAC', label: 'USB DAC / Sound Card', desc: 'ส่งออกเสียงความละเอียดสูง' },
  { id: 'CAR_AUX', label: 'รถยนต์ / สาย AUX', desc: 'จูนเบสและเวทีเสียงสำหรับห้องโดยสาร' },
  { id: 'HEADPHONES', label: 'หูฟังมีสาย (Headphones)', desc: 'เหมาะสำหรับโหมด 3D Surround และ 8D' },
];

export function OutputDeviceModal({
  open,
  active,
  onSelect,
  onClose,
}: {
  open: boolean;
  active: OutputDeviceId;
  onSelect: (id: OutputDeviceId) => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="เลือกช่องออกเสียง">
      <div className="hw-panel rounded-xl w-full max-w-md p-5 flex flex-col gap-2.5">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-bold text-base text-cyan-300">เลือกช่องสัญญาณออก (Output)</h2>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        {OUTPUT_DEVICES.map((d) => {
          const isSel = d.id === active;
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                onSelect(d.id);
                onClose();
              }}
              className={`hw-btn rounded-lg p-3 flex items-center gap-3 text-left cursor-pointer ${
                isSel ? 'hw-btn-active-cyan' : ''
              }`}
            >
              <LedDot on={isSel} color="cyan" />
              <div>
                <div className="text-xs font-bold text-slate-100">{d.label}</div>
                <div className="text-[11px] text-slate-400">{d.desc}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function EarTuneModal({
  open,
  curve,
  onApply,
  onClose,
}: {
  open: boolean;
  curve: number[];
  onApply: (next: number[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<number[]>(() =>
    curve.length === 10 ? [...curve] : new Array(10).fill(0),
  );

  useEffect(() => {
    if (open) {
      setDraft(curve.length === 10 ? [...curve] : new Array(10).fill(0));
    }
  }, [open, curve]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="จูนตามหู">
      <div className="hw-panel rounded-xl w-full max-w-2xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base text-amber-400">👂 จูนตามหู (Ear Calibration)</h2>
            <p className="text-xs text-slate-400">ปรับความรู้สึกแต่ละย่านความถี่ให้สมดุลกับหูและลำโพงของคุณ</p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
          {ROOM_TUNE_FREQS.map((hz, i) => (
            <div key={hz} className="hw-panel-deep rounded-lg p-2 flex flex-col items-center gap-2">
              <span className="font-mono-tech text-[10px] text-cyan-300">
                {draft[i] > 0 ? `+${draft[i]}` : draft[i]}
              </span>
              <input
                type="range"
                min={-6}
                max={6}
                step={0.5}
                value={draft[i]}
                aria-label={`Ear tune ${hz} Hz`}
                onChange={(e) => {
                  const next = [...draft];
                  next[i] = parseFloat(e.target.value);
                  setDraft(next);
                }}
                className="w-20 h-4 -rotate-90 my-8 cursor-pointer accent-amber-400"
              />
              <span className="font-mono-tech text-[10px] text-slate-300">{formatFreq(hz)}</span>
            </div>
          ))}
        </div>

        <div className="flex justify-between gap-2">
          <button
            type="button"
            onClick={() => setDraft(new Array(10).fill(0))}
            className="hw-btn rounded-lg px-4 h-10 text-xs font-bold text-slate-200 cursor-pointer"
          >
            รีเซ็ตทั้งหมด
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="hw-btn rounded-lg px-4 h-10 text-xs font-bold text-slate-200 cursor-pointer">
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
              className="hw-btn hw-btn-active-amber rounded-lg px-5 h-10 text-xs font-bold text-amber-200 cursor-pointer"
            >
              นำค่าจูนไปใช้
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ConfirmResetModal({
  open,
  onConfirm,
  onClose,
}: {
  open: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="ยืนยันการรีเซ็ต">
      <div className="hw-panel rounded-xl w-full max-w-sm p-5 flex flex-col gap-3">
        <h2 className="font-bold text-base text-rose-400">ยืนยันรีเซ็ตค่าทั้งหมด?</h2>
        <p className="text-xs text-slate-300 leading-relaxed">
          ค่า EQ, FX, พาราเมตริก และพรีเซ็ตที่คุณบันทึกไว้จะถูกล้างและกลับไปเป็นค่าเริ่มต้น
        </p>
        <div className="flex justify-end gap-2 mt-2">
          <button type="button" onClick={onClose} className="hw-btn rounded-lg px-4 h-10 text-xs font-bold text-slate-200 cursor-pointer">
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="hw-btn hw-btn-active-red rounded-lg px-5 h-10 text-xs font-bold text-rose-200 cursor-pointer"
          >
            ยืนยันรีเซ็ต
          </button>
        </div>
      </div>
    </div>
  );
}

export function FullscreenVisualizer({
  open,
  meters,
  flashOn,
  flashSensitivity,
  onClose,
}: {
  open: boolean;
  meters: MeterSnapshot;
  flashOn: boolean;
  flashSensitivity: number;
  onClose: () => void;
}) {
  if (!open) return null;
  const subEnergy = Math.max(0, (meters.subRmsDb + 45) / 45);
  const flashAlpha =
    flashOn && subEnergy > 1 - flashSensitivity / 115
      ? Math.min(0.45, subEnergy * 0.5)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#04060a] flex flex-col p-4 select-none"
      style={{
        boxShadow: flashAlpha > 0 ? `inset 0 0 180px rgba(244, 180, 74, ${flashAlpha})` : 'none',
      }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="สเปกตรัมเต็มจอ"
    >
      <div className="flex items-center justify-between text-xs text-slate-300 mb-3">
        <span className="font-mono-tech font-bold text-cyan-300">
          {meters.dominantHz > 0 ? `${meters.dominantHz} Hz · ${meters.rmsDb.toFixed(1)} dB` : 'รอสัญญาณเสียง'}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="hw-btn rounded-lg px-4 h-9 text-xs font-bold text-slate-100 cursor-pointer"
        >
          ปิดเต็มจอ (ESC)
        </button>
      </div>
      <div className="flex-1 flex items-end gap-1">
        {Array.from(meters.spectrum).map((v, i) => {
          const pct = Math.max(2, Math.min(100, v * 100));
          const hue = (i / meters.spectrum.length) * 300;
          return (
            <div
              key={i}
              className="flex-1 rounded-t-sm transition-[height] duration-75"
              style={{
                height: `${pct}%`,
                background: `linear-gradient(180deg, hsl(${hue}, 90%, 66%) 0%, hsl(${hue}, 85%, 38%) 100%)`,
                boxShadow: v > 0.2 ? `0 0 12px hsl(${hue}, 90%, 55%)` : 'none',
              }}
            />
          );
        })}
      </div>
      <div className="text-center text-xs text-slate-500 mt-2">แตะที่หน้าจอเพื่อกลับ</div>
    </div>
  );
}
