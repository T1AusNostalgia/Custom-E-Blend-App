import { convertOctane, normalizeUnit, type OctaneScale, type VolumeUnit } from "@/lib/blendMath";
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
  tunes: Tune[];
  activeTuneId: string;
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
  tunes: defaultTunes(),
  activeTuneId: "tune-e30",
};

const defaultSettings: Settings = {
  volumeUnit: "L",
  octaneScale: "AKI",
  reminderEnabled: false,
  reminderMinutes: 30,
  reminderMessage: "Check ethanol content sensor / fuel trims after your fill-up",
  seasonalNote: "Winter pump E85 is often closer to E51–E70. Edit the ethanol pump % before you blend.",
  theme: "dark",
  accent: "lime",
  keepAwake: false,
  basePricePerL: 0,
  ethPricePerL: 0,
  showPrices: false,
};

export const REGIONS = [
  { id: "au", label: "Australia", unit: "L" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 10, ethE: 85, baseOct: 91, pumps: "RON 91 / 95 / 98 · E10 / E85" },
  { id: "us", label: "United States", unit: "usgal" as VolumeUnit, scale: "AKI" as OctaneScale, baseE: 10, ethE: 85, baseOct: 87, pumps: "AKI 87 / 91 / 93 · E10 / E85" },
  { id: "eu", label: "Europe", unit: "L" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 10, ethE: 85, baseOct: 95, pumps: "RON 95 / 98 · E10 / E85" },
  { id: "uk", label: "United Kingdom", unit: "ukgal" as VolumeUnit, scale: "RON" as OctaneScale, baseE: 10, ethE: 85, baseOct: 95, pumps: "RON 95 / 97 / 99 · litres shown as UK gal" },
];

type FlexState = {
  vehicles: Vehicle[];
  logs: FillLog[];
  settings: Settings;
  selectedVehicleId: string;
  pendingReminder: PendingReminder;
  reminderBanner: string | null;
  undoLogId: string | null;
  setSelected: (id: string) => void;
  upsertVehicle: (v: Vehicle) => void;
  deleteVehicle: (id: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  setScale: (scale: OctaneScale) => void;
  applyRegion: (regionId: string) => void;
  addLog: (log: FillLog) => void;
  updateLog: (log: FillLog) => void;
  deleteLog: (id: string) => void;
  undoLastLog: () => void;
  setLastEthanol: (vehicleId: string, pct: number) => void;
  armReminder: (message: string, minutes: number) => void;
  clearReminderBanner: () => void;
  consumeDueReminder: (now: number) => void;
  migrate: () => void;
  replaceAll: (data: { vehicles: Vehicle[]; logs: FillLog[]; settings: Settings }) => void;
};

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
}

export function newId(prefix: string): string {
  return uid(prefix);
}

export const useFlexStore = create<FlexState>()(
  persist(
    (set) => ({
      vehicles: [seedVehicle],
      logs: [],
      settings: defaultSettings,
      selectedVehicleId: SEED_VEHICLE_ID,
      pendingReminder: null,
      reminderBanner: null,
      undoLogId: null,
      setSelected: (id) => set({ selectedVehicleId: id }),
      upsertVehicle: (v) =>
        set((s) => {
          const exists = s.vehicles.some((x) => x.id === v.id);
          return {
            vehicles: exists ? s.vehicles.map((x) => (x.id === v.id ? v : x)) : [...s.vehicles, v],
            selectedVehicleId: v.id,
          };
        }),
      deleteVehicle: (id) =>
        set((s) => {
          const vehicles = s.vehicles.filter((v) => v.id !== id);
          const next = vehicles[0];
          return {
            vehicles,
            logs: s.logs.filter((l) => l.vehicleId !== id),
            selectedVehicleId: s.selectedVehicleId === id ? (next?.id ?? "") : s.selectedVehicleId,
          };
        }),
      updateSettings: (patch) => set((s) => ({ settings: { ...defaultSettings, ...s.settings, ...patch } })),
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
            settings: { ...s.settings, volumeUnit: region.unit, octaneScale: region.scale },
            logs: s.logs.map((l) => ({
              ...l,
              baseOctane: conv(l.baseOctane),
              ethOctane: conv(l.ethOctane),
              resultOctane: conv(l.resultOctane),
              octaneScale: region.scale,
            })),
          };
        }),
      addLog: (log) => set((s) => ({ logs: [log, ...s.logs], undoLogId: log.id })),
      updateLog: (log) => set((s) => ({ logs: s.logs.map((l) => (l.id === log.id ? log : l)) })),
      deleteLog: (id) => set((s) => ({ logs: s.logs.filter((l) => l.id !== id), undoLogId: s.undoLogId === id ? null : s.undoLogId })),
      undoLastLog: () =>
        set((s) => {
          const log = s.logs.find((l) => l.id === s.undoLogId);
          if (!log) return s;
          return {
            logs: s.logs.filter((l) => l.id !== log.id),
            undoLogId: null,
            vehicles: s.vehicles.map((v) =>
              v.id === log.vehicleId ? { ...v, lastEthanolPct: log.priorEthanolPct } : v,
            ),
          };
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
          },
          vehicles: s.vehicles.map((v) => ({
            ...v,
            tunes: v.tunes?.length ? v.tunes : defaultTunes(),
            activeTuneId: v.activeTuneId || v.tunes?.[0]?.id || "tune-e30",
          })),
          logs: s.logs.map((l) => ({
            cost: 0,
            station: "",
            pumpNumber: "",
            ltft: null,
            stft: null,
            eca: null,
            tuneName: "",
            priorEthanolPct: l.resultE,
            ...l,
          })),
        })),
      replaceAll: (data) =>
        set({
          vehicles: data.vehicles,
          logs: data.logs,
          settings: { ...defaultSettings, ...data.settings, volumeUnit: normalizeUnit(String(data.settings.volumeUnit)) },
          selectedVehicleId: data.vehicles[0]?.id ?? "",
          undoLogId: null,
        }),
    }),
    {
      name: "flexmix-v1",
      skipHydration: true,
      partialize: (s) => ({
        vehicles: s.vehicles,
        logs: s.logs,
        settings: s.settings,
        selectedVehicleId: s.selectedVehicleId,
        pendingReminder: s.pendingReminder,
      }),
    },
  ),
);
