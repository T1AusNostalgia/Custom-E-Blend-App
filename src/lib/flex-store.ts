import { isLanguage, type LanguageSetting } from '@/i18n/translations';


import { convertOctane, normalizeUnit, type OctaneScale, type VolumeUnit } from "@/lib/blendMath";
import { repairMojibake } from "@/lib/text-repair";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type { OctaneScale, VolumeUnit };
export type LevelMode = "percent" | "volume";
export type ThemeMode = "dark" | "oled" | "light";
export type Accent = "lime" | "blue" | "red" | "amber" | "purple" | "cyan";

export type Tune = {
  id: string;
  name: string;
  targetE: number;
  minE: number;
  maxE: number;
  notes: string;
};

export type Vehicle = {
  id: string;
  name: string;
  make: string;
  model: string;
  year: string;
  tankCapacityL: number;
  calibrationOffsetL: number;
  reserveL: number;
  defaultBaseE: number;
  defaultBaseOctane: number;
  defaultEthE: number;
  defaultEthOctane: number;
  defaultTargetE: number;
  lastEthanolPct: number;
  /**
   * Optional offset in percentage points added to an ECA / sensor E% reading to estimate the tank's real E%
   * (seasonal E85 drift, sensor error). Estimate only: it never changes pump presets or logged data.
   */
  ecaBias: number;
  /** Id of the vehicle preset this car was set up from (vehicle-presets.ts). Bookkeeping only; used for brand notes. */
  presetId?: string;
  tunes: Tune[];
  activeTuneId: string;
};

export type PumpStatus = "good" | "timing-pull" | "watered-bad" | "low-e";
export type FuelPumpLog = {
  id: string;
  stationName: string;
  pumpNumber: string;
  fuelType: string;
  status: PumpStatus;
  suburb?: string;
  timingNote?: string;
  notes?: string;
  loggedAt: string;
};

export type FillLog = {
  id: string;
  vehicleId: string;
  createdAt: string;
  baseVolumeL: number;
  ethVolumeL: number;
  baseE: number;
  ethE: number;
  baseOctane: number;
  ethOctane: number;
  resultE: number;
  resultOctane: number;
  notes: string;
  octaneScale: OctaneScale;
  cost: number;
  station: string;
  pumpNumber: string;
  ltft: number | null;
  stft: number | null;
  eca: number | null;

  tuneName: string;
  priorEthanolPct: number;
};

export type Settings = {
  volumeUnit: VolumeUnit;
  octaneScale: OctaneScale;
  reminderEnabled: boolean;
  reminderMinutes: 15 | 30 | 60 | 120;
  reminderMessage: string;
  seasonalNote: string;
  theme: ThemeMode;
  accent: Accent;
  keepAwake: boolean;
  /** Currency per litre. Display converts with the volume unit. */
  basePricePerL: number;
  ethPricePerL: number;
  showPrices: boolean;
  activeRegion: string;
  simplifyMix: boolean;
  language: LanguageSetting;
  /** Ids of one-time tips the user has dismissed (e.g. "cluster-bmw"). */
  hintsDismissed: string[];
};

export type PendingReminder = { fireAt: number; message: string } | null;

export const SEED_VEHICLE_ID = "veh-daily";

export function defaultTunes(): Tune[] {
  return [
    { id: "tune-stock", name: "Stock pump", targetE: 10, minE: 0, maxE: 15, notes: "Pump fuel only. No extra timing." },
    { id: "tune-e30", name: "E30 map", targetE: 30, minE: 25, maxE: 35, notes: "Typical modest timing and boost bump." },
    { id: "tune-e50", name: "E50 map", targetE: 50, minE: 45, maxE: 55, notes: "Confirm injectors and fuel pump headroom." },
    { id: "tune-flex", name: "Flex / ECA", targetE: 40, minE: 10, maxE: 85, notes: "Content sensor trims the map. Log the sensor reading." },
  ];
}

export const seedVehicle: Vehicle = {
  id: SEED_VEHICLE_ID,
  name: "Daily",
  make: "Example",
  model: "Sport sedan",
  year: "2022",
  tankCapacityL: 60,
  calibrationOffsetL: 0,
  reserveL: 5,
  defaultBaseE: 10,
  defaultBaseOctane: 91,
  defaultEthE: 85,
  defaultEthOctane: 105,
  defaultTargetE: 30,
  lastEthanolPct: 10,
  ecaBias: 0,
  tunes: defaultTunes(),
  activeTuneId: "tune-e30",
};

const defaultSettings: Settings = {
  volumeUnit: "L",
  octaneScale: "AKI",
  reminderEnabled: false,
  reminderMinutes: 30,
  reminderMessage: "Check ethanol content sensor / fuel trims after your fill-up",
  seasonalNote: "Winter pump E85 is often closer to E51\u2013E70. Edit the ethanol pump % before you blend.",
  theme: "dark",
  accent: "lime",
  keepAwake: false,
  basePricePerL: 0,
  ethPricePerL: 0,
  showPrices: false,
  simplifyMix: false,
  activeRegion: "Australia",
  language: "auto",
  hintsDismissed: [],
};

export const REGIONS = [
  { id: "au", label: "Australia", unit: "L" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 10, ethE: 85, baseOct: 91, pumps: "RON 91 / 95 / 98 · E10 / E85" },
  { id: "us", label: "United States", unit: "usgal" as VolumeUnit, scale: "AKI" as OctaneScale, baseE: 10, ethE: 85, baseOct: 87, pumps: "AKI 87 / 91 / 93 · E10 / E85" },
  { id: "ca", label: "Canada", unit: "usgal" as VolumeUnit, scale: "AKI" as OctaneScale, baseE: 10, ethE: 85, baseOct: 87, pumps: "AKI 87 / 89 / 91 / 94 · E10 / E85" },
  { id: "uk", label: "United Kingdom", unit: "ukgal" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 10, ethE: 85, baseOct: 95, pumps: "RON 95 / 97 / 99 · litres shown as UK gal" },
  { id: "eu", label: "Europe", unit: "L" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 10, ethE: 85, baseOct: 95, pumps: "RON 95 / 98 / 100 · E10 / E85" },
  { id: "th", label: "Thailand", unit: "L" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 10, ethE: 85, baseOct: 91, pumps: "Gasohol 91 / 95 / E20 / E85" },
  { id: "jp", label: "Japan", unit: "L" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 0, ethE: 100, baseOct: 90, pumps: "RON 90 / 100" },
  { id: "br", label: "Brazil", unit: "L" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 30, ethE: 100, baseOct: 93, pumps: "RON E30+ / E100" },
];

export type ToastKind = "add-fill" | "delete-fill" | "delete-pump";
/** The single bottom toast slot. Transient: never persisted (see partialize). */
export type Toast = { id: number; kind: ToastKind; message: string; expiresAt: number } | null;
export type DeletedFillUndo = { log: FillLog; index: number } | null;
export type DeletedPumpUndo = { row: FuelPumpLog; index: number } | null;

/** How long the Undo toast stays up before it dismisses itself. */
export const TOAST_MS = 7000;
let toastSeq = 0;

/**
 * Opens the one toast slot. Anything the previous toast could still undo is dropped, so a stale
 * Undo can never act after its banner has been replaced.
 */
function openToast(kind: ToastKind, message: string) {
  return {
    toast: { id: ++toastSeq, kind, message, expiresAt: Date.now() + TOAST_MS } as Toast,
    undoLogId: null as string | null,
    deletedFillUndo: null as DeletedFillUndo,
    deletedPumpUndo: null as DeletedPumpUndo,
  };
}

type FlexState = {
  vehicles: Vehicle[];
  logs: FillLog[];
  pumpLogs: FuelPumpLog[];
  settings: Settings;
  selectedVehicleId: string;
  pendingReminder: PendingReminder;
  reminderBanner: string | null;
  undoLogId: string | null;
  deletedFillUndo: DeletedFillUndo;
  deletedPumpUndo: DeletedPumpUndo;
  toast: Toast;
  setSelected: (id: string) => void;
  upsertVehicle: (v: Vehicle) => void;
  deleteVehicle: (id: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  setActiveRegion: (activeRegion: string) => void;
  setScale: (scale: OctaneScale) => void;
  applyRegion: (regionId: string) => void;
  addLog: (log: FillLog) => void;
  updateLog: (log: FillLog) => void;
  deleteLog: (id: string) => void;
  addPumpLog: (entry: Omit<FuelPumpLog, "id" | "loggedAt">) => void;
  /** Adds only rows that are new (by id, or station + pump # + time). Never overwrites or deletes existing rows. */
  mergePumpLogs: (incoming: FuelPumpLog[]) => { added: number; duplicates: number };
  /**
   * Backup import (default): adds only what is new, never deletes or overwrites. Vehicles and fill logs match on id;
   * pump logs on id or station + pump # + time. Returns what was added and what was skipped as already present.
   */
  mergeData: (incoming: { vehicles?: Vehicle[]; logs?: FillLog[]; pumpLogs?: FuelPumpLog[] }) => MergeCounts;
  updatePumpLog: (id: string, patch: Partial<FuelPumpLog>) => void;
  deletePumpLog: (id: string) => void;
  undoLastLog: () => void;
  undoDeleteLog: () => void;
  undoDeletePumpLog: () => void;
  dismissToast: (id?: number) => void;
  setLastEthanol: (vehicleId: string, pct: number) => void;
  armReminder: (message: string, minutes: number) => void;
  clearReminderBanner: () => void;
  consumeDueReminder: (now: number) => void;
  migrate: () => void;
  replaceAll: (data: { vehicles: Vehicle[]; logs: FillLog[]; pumpLogs?: FuelPumpLog[]; settings: Settings }) => void;
}

export type MergeCounts = {
  vehicles: { added: number; duplicates: number };
  logs: { added: number; duplicates: number };
  pumpLogs: { added: number; duplicates: number };
};

export const useFlexStore = create<FlexState>()(
  persist(
    (set, get) => ({
      vehicles: [seedVehicle],
      logs: [],
      pumpLogs: [],
      settings: defaultSettings,
      selectedVehicleId: seedVehicle.id,
      pendingReminder: null,
      reminderBanner: null,
      undoLogId: null,
      deletedFillUndo: null,
      deletedPumpUndo: null,
      toast: null,
      setSelected: (selectedVehicleId) => set({ selectedVehicleId }),
      upsertVehicle: (v) => set((st) => ({ vehicles: st.vehicles.some((x) => x.id === v.id) ? st.vehicles.map((x) => (x.id === v.id ? v : x)) : [v, ...st.vehicles] })),
      deleteVehicle: (id) => set((st) => { const vehicles = st.vehicles.filter((v) => v.id !== id); const next = vehicles[0]; return { vehicles, logs: st.logs.filter((l) => l.vehicleId !== id), selectedVehicleId: st.selectedVehicleId === id ? (next?.id ?? "") : st.selectedVehicleId, ...(st.deletedFillUndo?.log.vehicleId === id ? { deletedFillUndo: null, toast: st.toast?.kind === "delete-fill" ? null : st.toast } : {}) }; }),
      updateSettings: (patch) => set((st) => ({ settings: { ...defaultSettings, ...st.settings, ...patch } })),
      setActiveRegion: (activeRegion) => set((s) => ({ settings: { ...defaultSettings, ...s.settings, activeRegion } })),
      setScale: (scale) =>
        set((s) => {
          if (s.settings.octaneScale === scale) return s;
          const from = s.settings.octaneScale;
          const conv = (n: number) => convertOctane(n, from, scale);
          return {
            settings: { ...s.settings, octaneScale: scale },
            vehicles: s.vehicles.map((v) => ({
              ...v,
              defaultBaseOctane: conv(v.defaultBaseOctane),
              defaultEthOctane: conv(v.defaultEthOctane),
            })),
            logs: s.logs.map((l) => ({
              ...l,
              baseOctane: conv(l.baseOctane),
              ethOctane: conv(l.ethOctane),
              resultOctane: conv(l.resultOctane),
              octaneScale: scale,
            })),
          };
        }),
      applyRegion: (regionId) =>
        set((s) => {
          const region = REGIONS.find((r) => r.id === regionId);
          if (!region) return s;
          const from = s.settings.octaneScale;
          const conv = (n: number) => convertOctane(n, from, region.scale);
          const vehicles = s.vehicles.map((v) => {
            const next = {
              ...v,
              defaultBaseOctane: conv(v.defaultBaseOctane),
              defaultEthOctane: conv(v.defaultEthOctane),
            };
            if (v.id === s.selectedVehicleId) {
              next.defaultBaseE = region.baseE;
              next.defaultEthE = region.ethE;
              next.defaultBaseOctane = region.baseOct;
            }
            return next;
          });
          return {
            vehicles,
            settings: { ...s.settings, volumeUnit: region.unit, octaneScale: region.scale, activeRegion: region.label },
            logs: s.logs.map((l) => ({
              ...l,
              baseOctane: conv(l.baseOctane),
              ethOctane: conv(l.ethOctane),
              resultOctane: conv(l.resultOctane),
              octaneScale: region.scale,
            })),
          };
        }),
      addLog: (log) => set((s) => ({ logs: [log, ...s.logs], ...openToast("add-fill", "Fill logged"), undoLogId: log.id })),
      updateLog: (log) => set((s) => ({ logs: s.logs.map((l) => (l.id === log.id ? log : l)) })),
      deleteLog: (id) =>
        set((s) => {
          const index = s.logs.findIndex((l) => l.id === id);
          if (index < 0) return s;
          return {
            logs: s.logs.filter((l) => l.id !== id),
            ...openToast("delete-fill", "Fill deleted"),
            deletedFillUndo: { log: s.logs[index], index },
          };
        }),
      mergeData: (incoming) => {
        const before = get();
        const v = splitNewById(before.vehicles, incoming.vehicles ?? []);
        const l = splitNewById(before.logs, incoming.logs ?? []);
        const p = splitNewPumpLogs(before.pumpLogs, incoming.pumpLogs ?? []);
        const counts: MergeCounts = {
          vehicles: { added: v.fresh.length, duplicates: v.duplicates },
          logs: { added: l.fresh.length, duplicates: l.duplicates },
          pumpLogs: { added: p.fresh.length, duplicates: p.duplicates },
        };
        if (v.fresh.length + l.fresh.length + p.fresh.length === 0) return counts; // nothing new: state untouched
        set((cur) => {
          // Only lists that received new rows are touched (and re-sorted), so merging a shared car never reorders your logs.
          const patch: Partial<FlexState> = {
            // list positions changed, so any pending Undo would point at the wrong row
            undoLogId: null,
            deletedFillUndo: null,
            deletedPumpUndo: null,
            toast: null,
          };
          if (v.fresh.length > 0) {
            const vehicles = [...cur.vehicles, ...v.fresh];
            patch.vehicles = vehicles;
            if (!vehicles.some((x) => x.id === cur.selectedVehicleId)) patch.selectedVehicleId = vehicles[0]?.id ?? "";
          }
          if (l.fresh.length > 0) patch.logs = [...l.fresh, ...cur.logs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)); // newest first
          if (p.fresh.length > 0) patch.pumpLogs = [...p.fresh, ...cur.pumpLogs].sort((a, b) => pumpTime(b) - pumpTime(a));
          return patch;
        });
        get().migrate(); // normalise imported vehicles (ECA bias, tunes, ...)
        return counts;
      },
      mergePumpLogs: (incoming) => {
        const { fresh, duplicates } = splitNewPumpLogs(get().pumpLogs, incoming);
        if (fresh.length > 0) {
          set((st) => ({
            // newest first, like every other pump list; the sort is stable so equal times keep their order
            pumpLogs: [...fresh, ...st.pumpLogs].sort((a, b) => pumpTime(b) - pumpTime(a)),
            // a pending delete-undo remembers a list position that this merge just changed
            deletedPumpUndo: null,
            toast: st.toast?.kind === "delete-pump" ? null : st.toast,
          }));
        }
        return { added: fresh.length, duplicates };
      },
      addPumpLog: (entry) =>
        set((st) => ({
          pumpLogs: [{ ...entry, id: String(Date.now()), loggedAt: new Date().toISOString() }, ...st.pumpLogs],
          // new rows go on top, so a pending delete-undo keeps its place by shifting down one
          deletedPumpUndo: st.deletedPumpUndo ? { ...st.deletedPumpUndo, index: st.deletedPumpUndo.index + 1 } : null,
        })),
      updatePumpLog: (id, patch) => set((st) => ({ pumpLogs: st.pumpLogs.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
      deletePumpLog: (id) =>
        set((st) => {
          const index = st.pumpLogs.findIndex((x) => x.id === id);
          if (index < 0) return st;
          return {
            pumpLogs: st.pumpLogs.filter((x) => x.id !== id),
            ...openToast("delete-pump", "Pump log deleted"),
            deletedPumpUndo: { row: st.pumpLogs[index], index },
          };
        }),
      undoLastLog: () =>
        set((s) => {
          const log = s.logs.find((l) => l.id === s.undoLogId);
          if (!log) return { undoLogId: null, toast: null };
          return {
            logs: s.logs.filter((l) => l.id !== log.id),
            undoLogId: null,
            toast: null,
            vehicles: s.vehicles.map((v) =>
              v.id === log.vehicleId ? { ...v, lastEthanolPct: log.priorEthanolPct } : v,
            ),
          };
        }),
      undoDeleteLog: () =>
        set((s) => {
          const u = s.deletedFillUndo;
          if (!u) return { toast: null };
          if (s.logs.some((l) => l.id === u.log.id)) return { deletedFillUndo: null, toast: null };
          const logs = [...s.logs];
          logs.splice(Math.min(u.index, logs.length), 0, u.log);
          return { logs, deletedFillUndo: null, toast: null };
        }),
      undoDeletePumpLog: () =>
        set((s) => {
          const u = s.deletedPumpUndo;
          if (!u) return { toast: null };
          if (s.pumpLogs.some((x) => x.id === u.row.id)) return { deletedPumpUndo: null, toast: null };
          const pumpLogs = [...s.pumpLogs];
          pumpLogs.splice(Math.min(u.index, pumpLogs.length), 0, u.row);
          return { pumpLogs, deletedPumpUndo: null, toast: null };
        }),
      // With an id, only dismisses that toast (a stale timer can't close a newer one).
      dismissToast: (id) =>
        set((s) => {
          if (!s.toast || (id !== undefined && s.toast.id !== id)) return s;
          return { toast: null, undoLogId: null, deletedFillUndo: null, deletedPumpUndo: null };
        }),
      setLastEthanol: (vehicleId, pct) =>
        set((s) => ({
          vehicles: s.vehicles.map((v) => (v.id === vehicleId ? { ...v, lastEthanolPct: pct } : v)),
        })),
      armReminder: (message, minutes) =>
        set({
          pendingReminder: { fireAt: Date.now() + minutes * 60_000, message },
        }),
      clearReminderBanner: () => set({ reminderBanner: null }),
      consumeDueReminder: (now) =>
        set((s) => {
          if (!s.pendingReminder) return s;
          if (s.pendingReminder.fireAt > now) return s;
          return { pendingReminder: null, reminderBanner: s.pendingReminder.message };
        }),
      migrate: () =>

        set((s) => ({
          settings: {
            ...defaultSettings,
            ...s.settings,
            volumeUnit: normalizeUnit(String(s.settings.volumeUnit)),
            activeRegion: s.settings.activeRegion ?? defaultSettings.activeRegion,
            simplifyMix: s.settings.simplifyMix ?? defaultSettings.simplifyMix,
            language: isLanguage(s.settings.language) ? s.settings.language : defaultSettings.language,
            seasonalNote: repairMojibake(s.settings.seasonalNote ?? ""), // fixes the garbled dash saved by earlier versions
            hintsDismissed: Array.isArray(s.settings.hintsDismissed)
              ? s.settings.hintsDismissed.filter((x): x is string => typeof x === "string")
              : [],
          },
          vehicles: s.vehicles.map((v) => ({
            ...v,
            ecaBias: clampEcaBias(v.ecaBias),
            tunes: v.tunes?.length ? v.tunes : defaultTunes(),
            activeTuneId: v.activeTuneId || v.tunes?.[0]?.id || "tune-e30",
          })),
          logs: s.logs.map((l) => ({
            ...l,
            cost: l.cost ?? 0,
            station: l.station ?? "",
            pumpNumber: l.pumpNumber ?? "",
            ltft: l.ltft ?? null,
            stft: l.stft ?? null,
            eca: l.eca ?? null,
            tuneName: l.tuneName ?? "",
            notes: l.notes ?? "",
            priorEthanolPct: l.priorEthanolPct ?? l.resultE,
            octaneScale: l.octaneScale ?? s.settings.octaneScale,
          })),
        })),
      replaceAll: (data) =>
        set((s) => ({
          vehicles: data.vehicles,
          logs: data.logs,
          // keep the current pump logs when the caller doesn't provide any (older callers)
          pumpLogs: data.pumpLogs ?? s.pumpLogs,
          settings: { ...defaultSettings, ...data.settings, volumeUnit: normalizeUnit(String(data.settings.volumeUnit)) },
          selectedVehicleId: data.vehicles[0]?.id ?? "",
          undoLogId: null,
          deletedFillUndo: null,
          deletedPumpUndo: null,
          toast: null,
        })),
    }),
    {
      name: "flexmix-v1",
      skipHydration: true,
      // Persist data only. toast, undoLogId, deletedFillUndo and deletedPumpUndo are transient on purpose.
      partialize: (s) => ({
        vehicles: s.vehicles,
        logs: s.logs,
        pumpLogs: s.pumpLogs,
        settings: s.settings,
        selectedVehicleId: s.selectedVehicleId,
        pendingReminder: s.pendingReminder,
      }),
    },
  ),
);






/** ECA bias is limited to ±20 percentage points; anything larger is almost certainly a typo. */
export const ECA_BIAS_MAX = 20;

/** Normalises a stored / typed ECA bias: finite, within ±ECA_BIAS_MAX, one decimal. Missing or junk becomes 0. */
export function clampEcaBias(n: unknown): number {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(Math.max(-ECA_BIAS_MAX, Math.min(ECA_BIAS_MAX, x)) * 10) / 10;
}

/** Splits incoming rows into new ones and duplicates (same id), also catching repeats inside the incoming list. */
function splitNewById<T extends { id: string }>(existing: T[], incoming: T[]): { fresh: T[]; duplicates: number } {
  const ids = new Set(existing.map((x) => x.id));
  const fresh: T[] = [];
  let duplicates = 0;
  for (const row of incoming) {
    if (ids.has(row.id)) {
      duplicates += 1;
      continue;
    }
    ids.add(row.id);
    fresh.push(row);
  }
  return { fresh, duplicates };
}

/** Same for pump logs, which also match on station + pump # + time even when the ids differ. */
function splitNewPumpLogs(existing: FuelPumpLog[], incoming: FuelPumpLog[]): { fresh: FuelPumpLog[]; duplicates: number } {
  const ids = new Set(existing.map((r) => r.id));
  const keys = new Set(existing.map(pumpDedupeKey));
  const fresh: FuelPumpLog[] = [];
  let duplicates = 0;
  for (const row of incoming) {
    const key = pumpDedupeKey(row);
    if (ids.has(row.id) || keys.has(key)) {
      duplicates += 1;
      continue;
    }
    ids.add(row.id);
    keys.add(key);
    fresh.push(row);
  }
  return { fresh, duplicates };
}

function pumpTime(r: FuelPumpLog): number {
  const t = Date.parse(r.loggedAt);
  return Number.isFinite(t) ? t : 0;
}

/** Same station + pump number + moment = the same log, even if it was exported with a different id. */
function pumpDedupeKey(r: FuelPumpLog): string {
  const t = Date.parse(r.loggedAt);
  const when = Number.isFinite(t) ? String(t) : r.loggedAt;
  return `${r.stationName.trim().toLowerCase()}|${r.pumpNumber.trim().toLowerCase()}|${when}`;
}

export function newId(prefix = "id"): string {
  const raw = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}-${raw}`;
}