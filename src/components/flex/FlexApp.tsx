import { resolveLang, translations, SUPPORTED_LANGUAGES, LANGUAGE_NAMES, isLanguage, type Language, type LanguageSetting } from "@/i18n/translations";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  applyEcaBias,
  blendGuardrailInfo,
  buildBlendLadder,
  calculateBlend,
  calculateGaugeStop,
  calculateSplash,
  convertOctane,
  convertPricePerLiter,
  displayToLiters,
  estimateOctane,
  ethanolFromSeparation,
  formatVolume,
  GAUGE_STOPS,
  litersToDisplay,
  pricePerLiterFromDisplay,
  reasonKey,
  trimAlert,
  unitShort,
  usableCapacityL,
  type LadderRow,
  type ReasonCode,
} from "@/lib/blendMath";
import { BMW_TEST_MENU, brandsFirst, dismissHint, HINT_CLUSTER_BMW, isHintDismissed, restoreHint, vehicleBrand, type ClusterBrandId } from "@/lib/cluster-menu";
import {
  findVehiclePreset,
  PRESET_REGION_CODES,
  PRESET_REGIONS,
  presetDefaults,
  presetRegionFor,
  resolvePreset,
  VEHICLE_PRESETS,
  type PresetRegion,
} from "@/lib/vehicle-presets";
import {
  clampEcaBias,
  defaultTunes,
  ECA_BIAS_MAX,
  newId,
  REGIONS,
  useFlexStore,
  type Accent,
  type FillLog,
  type LevelMode,
  type OctaneScale,
  type ThemeMode,
  type FuelPumpLog,
  type PumpStatus,
  type Tune,
  type Vehicle,
  type VolumeUnit,
} from "@/lib/flex-store";
import {
  Car,
  Droplets,
  Fuel,
  History,
  Plus,
  Settings,
  Trash2,
  TriangleAlert,
} from "lucide-react";

type Tab = "mix" | "vehicles" | "history" | "pumps" | "settings";

const THEMES: { id: ThemeMode; label: string }[] = [
  { id: "dark", label: "Dark" },
  { id: "oled", label: "OLED" },
  { id: "light", label: "Light" },
];

const ACCENTS: { id: Accent; label: string; swatch: string }[] = [
  { id: "lime", label: "Lime", swatch: "#d6f25c" },
  { id: "blue", label: "Blue", swatch: "#5cb6f2" },
  { id: "red", label: "Red", swatch: "#ff5c6a" },
  { id: "amber", label: "Amber", swatch: "#f2b45c" },
  { id: "purple", label: "Purple", swatch: "#c084fc" },
  { id: "cyan", label: "Cyan", swatch: "#5ce1e6" },
];

/**
 * Hover tooltip for the trend chart. recharts' default is a white box with the series colour as text, which is
 * unreadable for light accents on dark themes (lime on white is 1.3:1). These use the theme's tooltip tokens
 * (styles.css), so every theme x accent pair stays above 4.5:1; styles.contrast.test.ts checks that.
 */
const CHART_TOOLTIP = {
  cursor: { stroke: "var(--color-muted)", strokeDasharray: "3 3" },
  contentStyle: {
    background: "var(--color-tooltip-bg)",
    border: "1px solid var(--color-tooltip-border)",
    borderRadius: 8,
    boxShadow: "0 4px 14px rgba(0, 0, 0, 0.45)",
    color: "var(--color-fg)",
  },
  labelStyle: { color: "var(--color-muted)" },
  itemStyle: { color: "var(--color-primary)", fontWeight: 600 },
} as const;

const EthanolTrendChart = lazy(() =>
  import("recharts").then((m) => ({
    default: function EthanolTrendChart({ points }: { points: { t: string; e: number }[] }) {
      return (
        <m.ResponsiveContainer width="100%" height={168}>
          <m.LineChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <m.CartesianGrid stroke="var(--color-border)" vertical={false} />
            <m.XAxis dataKey="t" tick={{ fill: "var(--color-muted)", fontSize: 10 }} />
            <m.YAxis domain={[0, 100]} width={32} tick={{ fill: "var(--color-muted)", fontSize: 10 }} />
            <m.Tooltip {...CHART_TOOLTIP} />
            <m.Line type="monotone" dataKey="e" name="E%" stroke="var(--color-primary)" strokeWidth={2} dot={false} />
          </m.LineChart>
        </m.ResponsiveContainer>
      );
    },
  })),
);

const DELAYS = [15, 30, 60, 120] as const;

/** Gauge marks offered by "Stop at gauge" (Full is its own fill mode). */
const FILL_STOPS = [25, 50, 75] as const;

/** Volume steps (in the display unit) for the ladder's "By volume added" view. */
function ladderVolumeSteps(unit: string): number[] {
  return unit === "L" ? [5, 10, 15] : [1, 2, 3];
}

function ladderStopLabel(stop: number, full: string): string {
  if (stop >= 100) return full;
  if (Math.abs(stop - 100 / 3) < 0.01) return "⅓";
  if (stop === 50) return "½";
  if (Math.abs(stop - 200 / 3) < 0.01) return "⅔";
  if (stop === 75) return "¾";
  return `${Math.round(stop)}%`;
}

type Copy = (typeof translations)[Language];

/** Fills `{name}` placeholders in a translated string. Unknown placeholders are left as written. */
function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in vars ? String(vars[key]) : m));
}

/** Parses a typed number (dot or comma decimal). Blank or junk is null, never NaN. */
function parseTrim(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** "+2.5" / "-1" / "0": one decimal at most, explicit plus sign. */
function signed(n: number): string {
  return `${n > 0 ? "+" : ""}${Number(n.toFixed(1))}`;
}

/**
 * Which trim reminder (if any) applies to a vehicle. While LTFT / STFT are being typed, those values are compared
 * with the last logged LTFT; with nothing typed, the most recent logged fill is compared with the one before it.
 */
function trimNoteFor(logs: FillLog[], vehicleId: string, ltftText: string, stftText: string) {
  const mine = logs.filter((l) => l.vehicleId === vehicleId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const withLtft = mine.filter((l) => l.ltft !== null && l.ltft !== undefined);
  const typed = { ltft: parseTrim(ltftText), stft: parseTrim(stftText) };
  if (typed.ltft !== null || typed.stft !== null) {
    return { source: "entry" as const, alert: trimAlert(typed, withLtft[0] ?? null) };
  }
  const last = mine[0];
  if (!last) return null;
  const older = withLtft.find((l) => l.id !== last.id) ?? null;
  return { source: "last" as const, alert: trimAlert({ ltft: last.ltft ?? null, stft: last.stft ?? null }, older) };
}

/** Parses the tank-size field (dot or comma decimal, in the display unit) to litres. Blank, zero or junk is null. */
function tankFromInput(text: string, unit: VolumeUnit): number | null {
  const n = parseTrim(text);
  if (n === null || n <= 0 || n > 1000) return null;
  return displayToLiters(n, unit);
}

/** A solver reason in the active language; falls back to the solver's English sentence when there is no code. */
function reasonText(code: ReasonCode | null | undefined, fallback: string | null, t: Copy): string | null {
  return code ? t[reasonKey(code)] : fallback;
}

/** The ethanol test-kit note in the active language (built from the structured result, not the English note). */
function testerNote(
  r: { noteCode: "testerNoSample" | "testerLayerTooLarge" | "testerResult"; ethanolPct: number; waterShort: boolean },
  t: Copy,
): string {
  if (r.noteCode !== "testerResult") return t[r.noteCode];
  return fmt(t.testerResult, { pct: r.ethanolPct.toFixed(1) }) + (r.waterShort ? ` ${t.testerWaterShort}` : "");
}

/** Renders `**bold**` spans from a translated string (used by the FAQ / guide bodies). */
function Rich({ text }: { text: string }) {
  return <>{text.split("**").map((part, i) => (i % 2 === 1 ? <b key={i}>{part}</b> : part))}</>;
}

/** Values handed from the Pumps tab to the Mix tab by "Use in Mix". Octane is already in the active scale. */
type MixPrefill = { station: string; pumpNo: string; baseE?: number; baseOct?: number; ethE?: number; ethOct?: number };

function tap() {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(8);
    } catch {
      /* ignore */
    }
  }
}

function chip(on: boolean): string {
  return `h-12 rounded-xl px-3 text-sm ${
    on ? "bg-primary text-primary-fg" : "border border-border bg-surface"
  }`;
}

async function shareSummary(text: string) {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ text });
      return;
    } catch {
      /* user cancelled or share failed */
    }
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* clipboard unavailable */
  }
}

/**
 * Region + scale aware base octane presets. Keyed strictly by the active region label and the
 * RON/AKI scale from settings. Shared by MixTab's Base octane selector and PumpsTab's grade picker.
 */
function regionBaseOctanePresets(regionLabel: string, currentScale: OctaneScale): { pump: number[]; race: number[] } {
  const r = regionLabel.toLowerCase();
  let pump: number[] = [];
  let race: number[] = [];

  const isUSorCA = r.includes("united states") || r.includes("us") || r.includes("canada") || r.includes("ca");
  const isAustralia = r.includes("australia") || r.includes("au");

  if (isAustralia) {
    if (currentScale === "AKI") {
      pump = [83, 86, 87, 90, 95];
      race = [91, 93, 100];
    } else {
      pump = [91, 94, 95, 98, 105];
      race = [100, 102, 110];
    }
  } else if (isUSorCA) {
    if (currentScale === "AKI") {
      pump = [87, 89, 91, 93, 96];
      race = [98, 100, 102, 105];
    } else {
      pump = [91, 93, 95, 96, 98, 100, 102, 105];
      race = [105, 108, 110];
    }
  } else if (r.includes("uk") || r.includes("united kingdom")) {
    if (currentScale === "AKI") {
      pump = [91, 93, 95];
      race = [97, 104];
    } else {
      pump = [95, 97, 99];
      race = [102, 109];
    }
  } else if (r.includes("europe") || r.includes("eu")) {
    if (currentScale === "AKI") {
      pump = [91, 93, 95];
      race = [97, 103, 110];
    } else {
      pump = [95, 98, 100];
      race = [102, 108, 115];
    }
  } else if (r.includes("thailand") || r.includes("th")) {
    if (currentScale === "AKI") {
      pump = [87, 91, 100];
      race = [97, 103, 110];
    } else {
      pump = [91, 95, 105];
      race = [102, 108, 115];
    }
  } else if (r.includes("japan") || r.includes("jp")) {
    if (currentScale === "AKI") {
      pump = [86, 95];
      race = [97, 103, 110];
    } else {
      pump = [90, 100];
      race = [102, 108, 115];
    }
  } else if (r.includes("brazil") || r.includes("br")) {
    if (currentScale === "AKI") {
      pump = [89, 95];
      race = [100, 103, 110];
    } else {
      pump = [93, 100];
      race = [105, 108, 115];
    }
  } else {
    if (currentScale === "AKI") {
      pump = [83, 85, 87, 89];
      race = [95, 100, 105];
    } else {
      pump = [87, 89, 91, 93];
      race = [100, 105, 110];
    }
  }

  if (currentScale === "AKI" && !(isAustralia || isUSorCA)) {
    pump = pump.map((val) => Math.round((val / 1.045) * 10) / 10);
    race = race.map((val) => Math.round((val / 1.045) * 10) / 10);
  }

  return { pump, race };
}

/** Option label for a preset. Pump presets get the region hint (e.g. "94 (E10)", "105 (E85)" in Australia). */
function baseOctaneLabel(p: number, regionLabel: string, opts: { pump?: boolean; exact?: boolean } = {}): string {
  const { pump = false, exact = false } = opts;
  let label = Number.isInteger(p) || exact ? String(p) : p.toFixed(0);
  if (pump) {
    const r = regionLabel.toLowerCase();
    if (r.includes("australia") || r.includes("au")) {
      if (p === 94) label = "94 (E10)";
      if (p === 105) label = "105 (E85)";
    }
  }
  return label;
}

export function FlexApp() {
  const [hydrated, setHydrated] = useState(true);
  const [tab, setTab] = useState<Tab>("mix");
  const [mixPrefill, setMixPrefill] = useState<MixPrefill | null>(null);
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  useEffect(() => {
    void useFlexStore.persist.rehydrate().then(() => {
      useFlexStore.getState().migrate();
      useFlexStore.getState().consumeDueReminder(Date.now());
      setHydrated(true);
    });
  }, []);

  const pending = useFlexStore((s) => s.pendingReminder);
  const banner = useFlexStore((s) => s.reminderBanner);
  const clearBanner = useFlexStore((s) => s.clearReminderBanner);

  useEffect(() => {
    if (!hydrated || !pending) return;
    const wait = pending.fireAt - Date.now();
    if (wait <= 0) {
      useFlexStore.getState().consumeDueReminder(Date.now());
      return;
    }
    const id = window.setTimeout(() => {
      const message = useFlexStore.getState().pendingReminder?.message;
      useFlexStore.getState().consumeDueReminder(Date.now());
      if (message && typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification("FlexMix", { body: message });
        } catch {
          /* page may block notifications; the in-app banner still shows */
        }
      }
    }, wait);
    return () => window.clearTimeout(id);
  }, [hydrated, pending]);

  const settings = useFlexStore((s) => s.settings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  const toast = useFlexStore((s) => s.toast);
  const toastId = toast?.id ?? null;
  const toastExpiresAt = toast?.expiresAt ?? 0;
  const undoLastLog = useFlexStore((s) => s.undoLastLog);
  const undoDeleteLog = useFlexStore((s) => s.undoDeleteLog);
  const undoDeletePumpLog = useFlexStore((s) => s.undoDeletePumpLog);

  // Auto-dismiss: one timer per toast id; a new toast clears the previous timer via cleanup.
  useEffect(() => {
    if (toastId === null) return;
    const id = window.setTimeout(
      () => useFlexStore.getState().dismissToast(toastId),
      Math.max(0, toastExpiresAt - Date.now()),
    );
    return () => window.clearTimeout(id);
  }, [toastId, toastExpiresAt]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.dataset.accent = settings.accent;
  }, [settings.theme, settings.accent]);

  useEffect(() => {
    if (!settings.keepAwake || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let released = false;
    let sentinel: { release: () => Promise<void> } | null = null;
    void navigator.wakeLock.request("screen").then((lock) => {
      if (released) void lock.release();
      else sentinel = lock;
    }).catch(() => undefined);
    return () => {
      released = true;
      void sentinel?.release();
    };
  }, [settings.keepAwake]);

  if (!hydrated) return null;

  return (
    <div
      data-theme={settings.theme}
      data-accent={settings.accent}
      className="mx-auto flex min-h-dvh w-full max-w-lg flex-col bg-bg text-fg"
    >
      <header className="flex items-end justify-between px-4 pt-5 pb-3">
        <div>
          <p className="font-mono text-xs tracking-[0.22em] text-primary uppercase">
            {offline ? (t.offlineBadge ?? "Offline · saved on this device") : (t.onDevice ?? "On device")}
          </p>
          <h1 className="font-display text-3xl leading-none">FlexMix</h1>
        </div>
        <p className="max-w-40 text-right text-xs leading-snug text-muted">
          {t.headerSubtitle ?? "Blend math, octane estimate, fuel log. No account."}
        </p>
      </header>

      {banner && (
        <div className="mx-4 mb-3 flex items-start gap-3 rounded-xl border border-primary/40 bg-primary/10 px-3 py-3">
          <Droplets className="mt-0.5 size-5 shrink-0 text-primary" />
          <p className="flex-1 text-sm">{banner}</p>
          <button type="button" className="text-sm text-primary" onClick={clearBanner}>
            {t.dismiss}
          </button>
        </div>
      )}

      <main className="flex-1 px-4 pb-28">
        {tab === "mix" && <MixTab simplifyMix={settings.simplifyMix} prefill={mixPrefill} onPrefillUsed={() => setMixPrefill(null)} />}
        {tab === "vehicles" && <VehiclesTab />}
        {tab === "history" && <HistoryTab />}
        {tab === "pumps" && (
          <PumpsTab
            onUseInMix={(prefill) => {
              setMixPrefill(prefill);
              setTab("mix");
            }}
          />
        )}
        {tab === "settings" && <SettingsTab />}
      </main>

      {toast && (
        <div className="fixed inset-x-0 bottom-20 z-30 mx-auto flex w-full max-w-lg items-center justify-between gap-3 px-4">
          <div role="status" aria-live="polite" className="flex h-12 flex-1 items-center justify-between rounded-xl bg-primary px-4 text-primary-fg shadow">
            <span className="text-sm font-semibold">
              {toast.kind === "add-fill" ? t.fillLogged : toast.kind === "delete-fill" ? t.fillDeleted : t.pumpLogDeleted}
            </span>
            <button
              type="button"
              className="h-10 px-2 text-sm font-semibold underline"
              onClick={() => {
                tap();
                if (toast.kind === "add-fill") undoLastLog();
                else if (toast.kind === "delete-fill") undoDeleteLog();
                else undoDeletePumpLog();
              }}
            >
              {t.undo}
            </button>
          </div>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-lg border-t border-border bg-bg/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur">
        <ul className="grid grid-cols-5 gap-1">
          <TabButton id="mix" tab={tab} setTab={setTab} icon={<Droplets className="size-5" />} label={t.navMix ?? "Mix"} />
          <TabButton id="pumps" tab={tab} setTab={setTab} icon={<Fuel className="size-5" />} label={t.navPumps} />
          <TabButton id="vehicles" tab={tab} setTab={setTab} icon={<Car className="size-5" />} label={t.navCars ?? "Cars"} />
          <TabButton id="history" tab={tab} setTab={setTab} icon={<History className="size-5" />} label={t.navLog ?? "Log"} />
          <TabButton id="settings" tab={tab} setTab={setTab} icon={<Settings className="size-5" />} label={t.navSetup ?? "Setup"} />
        </ul>
      </nav>
    </div>
  );
}

function TabButton({
  id,
  tab,
  setTab,
  icon,
  label,
}: {
  id: Tab;
  tab: Tab;
  setTab: (t: Tab) => void;
  icon: ReactNode;
  label: string;
}) {
  const on = tab === id;
  return (
    <li>
      <button
        type="button"
        onClick={() => setTab(id)}
        className={`flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-xl text-xs ${
          on ? "bg-surface text-primary" : "text-muted"
        }`}
      >
        {icon}
        {label}
      </button>
    </li>
  );
}

function MixTab({ simplifyMix, prefill, onPrefillUsed }: { simplifyMix: boolean; prefill: MixPrefill | null; onPrefillUsed: () => void }) {
  const vehicles = useFlexStore((s) => s.vehicles);
  const selectedId = useFlexStore((s) => s.selectedVehicleId);
  const setSelected = useFlexStore((s) => s.setSelected);
  const settings = useFlexStore((s) => s.settings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  const addLog = useFlexStore((s) => s.addLog);
  const setLastEthanol = useFlexStore((s) => s.setLastEthanol);
  const armReminder = useFlexStore((s) => s.armReminder);
  const upsertVehicle = useFlexStore((s) => s.upsertVehicle);
  const logs = useFlexStore((s) => s.logs);
  const vehicle = vehicles.find((v) => v.id === selectedId) ?? vehicles[0];

  const [levelMode, setLevelMode] = useState<LevelMode>("percent");
  const [levelPercent, setLevelPercent] = useState(25);
  const [remainDisplay, setRemainDisplay] = useState("10");
  const [currentE, setCurrentE] = useState(vehicle?.lastEthanolPct ?? 10);
  const [baseE, setBaseE] = useState(vehicle?.defaultBaseE ?? 10);
  const [ethE, setEthE] = useState(vehicle?.defaultEthE ?? 85);
  const [baseOct, setBaseOct] = useState(vehicle?.defaultBaseOctane ?? 91);
  const [ethOct, setEthOct] = useState(vehicle?.defaultEthOctane ?? 105);
  const [targetE, setTargetE] = useState(vehicle?.defaultTargetE ?? 30);
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [mixMode, setMixMode] = useState<"fill" | "splash">("fill");
  const [fillMode, setFillMode] = useState<"full" | "stop" | "custom">("full");
  const [fillStop, setFillStop] = useState<(typeof FILL_STOPS)[number]>(50);
  const partial = fillMode === "custom"; // "Custom volume": litres to ADD at the pump (not the target total in the tank)
  const [ladderOpen, setLadderOpen] = useState(false);
  const [ladderKind, setLadderKind] = useState<"gauge" | "volume">("gauge");
  const [partialDisplay, setPartialDisplay] = useState("20");
  const [splashKind, setSplashKind] = useState<"ethanol" | "base">("ethanol");
  const [splashDisplay, setSplashDisplay] = useState("10");
  const [fineLevel, setFineLevel] = useState(false); // slider / exact volume are secondary to the quick level buttons
  const [tankDisplay, setTankDisplay] = useState("");
  const [tuneId, setTuneId] = useState(vehicle?.activeTuneId ?? "tune-e30");
  const [station, setStation] = useState("");
  const [pumpNo, setPumpNo] = useState("");
  const [ltft, setLtft] = useState("");
  const [stft, setStft] = useState("");
  const [eca, setEca] = useState("");
  const [showTester, setShowTester] = useState(false);
  const [sampleMl, setSampleMl] = useState("100");
  const [waterMl, setWaterMl] = useState("50");
  const [gasMl, setGasMl] = useState("0");
  const unitRef = useRef(settings.volumeUnit);
  const scaleRef = useRef(settings.octaneScale);

  useEffect(() => {
    if (!vehicle) return;
    setCurrentE(vehicle.lastEthanolPct);
    setBaseE(vehicle.defaultBaseE);
    setEthE(vehicle.defaultEthE);
    setBaseOct(vehicle.defaultBaseOctane);
    setEthOct(vehicle.defaultEthOctane);
    setTargetE(vehicle.defaultTargetE);
    setTuneId(vehicle.activeTuneId || vehicle.tunes[0]?.id || "");
    setSaved(null);
  }, [vehicle?.id]);

  // "Use in Mix" from the Pumps tab. Declared after the vehicle-default effect so it wins on mount.
  useEffect(() => {
    if (!prefill) return;
    setStation(prefill.station);
    setPumpNo(prefill.pumpNo);
    if (prefill.baseE !== undefined) setBaseE(prefill.baseE);
    if (prefill.baseOct !== undefined) setBaseOct(prefill.baseOct);
    if (prefill.ethE !== undefined) setEthE(prefill.ethE);
    if (prefill.ethOct !== undefined) setEthOct(prefill.ethOct);
    onPrefillUsed();
  }, [prefill]);

  useEffect(() => {
    if (unitRef.current === settings.volumeUnit) return;
    const prev = unitRef.current;
    unitRef.current = settings.volumeUnit;
    const conv = (raw: string) =>
      String(roundDisp(litersToDisplay(displayToLiters(Number(raw) || 0, prev), settings.volumeUnit)));
    setRemainDisplay((raw) => conv(raw));
    setPartialDisplay((raw) => conv(raw));
    setSplashDisplay((raw) => conv(raw));
  }, [settings.volumeUnit]);

  useEffect(() => {
    if (scaleRef.current === settings.octaneScale) return;
    const from = scaleRef.current;
    scaleRef.current = settings.octaneScale;
    setBaseOct((n) => convertOctane(n, from, settings.octaneScale));
    setEthOct((n) => convertOctane(n, from, settings.octaneScale));
  }, [settings.octaneScale]);

  // Region-aware Octane preset lists keyed strictly by settings.activeRegion
  const regionLabel = settings.activeRegion;
  const currentScale = settings.octaneScale;

  function getEthOctaneOptgroups() {
    const r = regionLabel.toLowerCase();
    let pump: number[] = [];
    let race: number[] = [];

    const isUSorCA = r.includes("united states") || r.includes("us") || r.includes("canada") || r.includes("ca");
    const isAustralia = r.includes("australia") || r.includes("au");
    const isRONRegion = r.includes("au") || r.includes("uk") || r.includes("eu") || r.includes("th") || r.includes("jp") || r.includes("br");

    if (isAustralia) {
      if (currentScale === "AKI") {
        pump = [90, 94, 96, 100];
        race = [102, 105, 110];
      } else {
        pump = [98, 100, 105, 110];
        race = [112, 115, 120];
      }
    } else if (isUSorCA) {
      if (currentScale === "AKI") {
        pump = [96, 98, 100, 102, 105];
        race = [108, 110, 115];
      } else {
        pump = [98, 105, 108, 110];
        race = [112, 115, 120];
      }
    } else if (r.includes("uk") || r.includes("united kingdom")) {
      if (currentScale === "AKI") {
        pump = [94, 97, 100];
        race = [104, 107, 110];
      } else {
        pump = [98, 102, 105];
        race = [109, 112, 115];
      }
    } else if (r.includes("europe") || r.includes("eu")) {
      if (currentScale === "AKI") {
        pump = [94, 97, 100, 103];
        race = [105, 110, 115];
      } else {
        pump = [98, 102, 105, 108];
        race = [110, 115, 120];
      }
    } else if (r.includes("thailand") || r.includes("th")) {
      if (currentScale === "AKI") {
        pump = [94, 97, 100];
        race = [103, 107, 110];
      } else {
        pump = [98, 102, 105];
        race = [108, 112, 115];
      }
    } else if (r.includes("japan") || r.includes("jp")) {
      if (currentScale === "AKI") {
        pump = [94, 97, 100];
        race = [103, 107, 110];
      } else {
        pump = [98, 102, 105];
        race = [108, 112, 115];
      }
    } else if (r.includes("brazil") || r.includes("br")) {
      if (currentScale === "AKI") {
        pump = [94, 100, 103];
        race = [105, 110, 115];
      } else {
        pump = [98, 105, 108];
        race = [110, 115, 120];
      }
    } else {
      if (currentScale === "AKI") {
        pump = [94, 96, 100];
        race = [105, 110];
      } else {
        pump = [98, 100, 105];
        race = [110, 115];
      }
    }
    
    // Add (E85) to 105 in Ethanol octane for RON regions
    if (isRONRegion && currentScale !== "AKI") {
      pump = pump.map(p => p === 105 ? 105 : p);
    }

    if (currentScale === "AKI" && !(isAustralia || isUSorCA)) {
      pump = pump.map((val) => Math.round((val / 1.045) * 10) / 10);
      race = race.map((val) => Math.round((val / 1.045) * 10) / 10);
    }

    return { pump, race };
  }

  const baseOptgroups = regionBaseOctanePresets(regionLabel, currentScale);
  const ethOptgroups = getEthOctaneOptgroups();

  const allBaseOptions = [...baseOptgroups.pump, ...baseOptgroups.race];
  const allEthOptions = [...ethOptgroups.pump, ...ethOptgroups.race];
  const unit = settings.volumeUnit;
  const usable = vehicle ? usableCapacityL(vehicle.tankCapacityL, vehicle.calibrationOffsetL) : 0;

  // "Stop at gauge": room between what is on board and the chosen mark (calculateGaugeStop owns that maths).
  const stopFill = useMemo(() => {
    if (!vehicle || fillMode !== "stop") return null;
    return calculateGaugeStop({
      usableCapacityL: usable,
      reserveL: vehicle.reserveL,
      levelMode,
      levelPercent,
      currentVolumeL: displayToLiters(Number(remainDisplay) || 0, unit),
      currentEthanolPct: currentE,
      baseEthanolPct: baseE,
      ethanolFuelPct: ethE,
      targetEthanolPct: targetE,
      stopPercent: fillStop,
      mode: "fill",
    });
  }, [vehicle, usable, levelMode, levelPercent, remainDisplay, unit, currentE, baseE, ethE, targetE, fillMode, fillStop]);
  const fillLimitL =
    mixMode !== "fill" ? null : fillMode === "custom" ? displayToLiters(Number(partialDisplay) || 0, unit) : fillMode === "stop" ? (stopFill?.roomL ?? 0) : null;

  // Optional "Blend options" ladder: in-between fills, only worked out while the section is open.
  const ladder = useMemo(() => {
    if (!vehicle || !ladderOpen || mixMode !== "fill") return [];
    return buildBlendLadder(
      {
        usableCapacityL: usable,
        reserveL: vehicle.reserveL,
        levelMode,
        levelPercent,
        currentVolumeL: displayToLiters(Number(remainDisplay) || 0, unit),
        currentEthanolPct: currentE,
        baseEthanolPct: baseE,
        ethanolFuelPct: ethE,
        targetEthanolPct: targetE,
      },
      ladderKind === "gauge" ? { kind: "gauge" } : { kind: "volume", stepsL: ladderVolumeSteps(unit).map((n) => displayToLiters(n, unit)) },
    );
  }, [vehicle, ladderOpen, mixMode, usable, levelMode, levelPercent, remainDisplay, unit, currentE, baseE, ethE, targetE, ladderKind]);

  // Tapping a ladder step hands it to the normal fill modes, so the result card and logging work exactly as before.
  function applyLadderRow(row: LadderRow) {
    tap();
    if (row.stop === 100) setFillMode("full");
    else if (row.stop === 50 || row.stop === 75) {
      setFillMode("stop");
      setFillStop(row.stop);
    } else {
      setFillMode("custom");
      setPartialDisplay(String(Math.round(litersToDisplay(row.addL, unit) * 100) / 100));
    }
  }

  const blend = useMemo(() => {
    if (!vehicle) return null;
    return calculateBlend({
      usableCapacityL: usable,
      reserveL: vehicle.reserveL,
      levelMode,
      levelPercent,
      currentVolumeL: displayToLiters(Number(remainDisplay) || 0, unit),
      currentEthanolPct: currentE,
      baseEthanolPct: baseE,
      ethanolFuelPct: ethE,
      targetEthanolPct: targetE,
      fillLimitL,
    });
  }, [vehicle, usable, levelMode, levelPercent, remainDisplay, unit, currentE, baseE, ethE, targetE, fillLimitL]);

  const splash = useMemo(() => {
    if (!blend || mixMode !== "splash") return null;
    return calculateSplash({
      currentVolumeL: blend.currentVolumeL,
      currentEthanolPct: currentE,
      baseEthanolPct: baseE,
      ethanolFuelPct: ethE,
      targetEthanolPct: targetE,
      alreadyPumpedL: displayToLiters(Number(splashDisplay) || 0, unit),
      alreadyKind: splashKind,
      roomL: blend.spaceL,
    });
  }, [blend, mixMode, currentE, baseE, ethE, targetE, splashDisplay, splashKind, unit]);

  const plan = splash
    ? {
        ok: splash.ok,
        reason: splash.reason,
        reasonCode: splash.reasonCode,
        baseToAddL: splash.baseToAddL,
        ethanolToAddL: splash.ethanolToAddL,
        totalFillL: splash.baseToAddL + splash.ethanolToAddL,
        resultingEthanolPct: splash.resultingEthanolPct,
        currentVolumeL: blend?.currentVolumeL ?? 0,
        spaceL: blend?.spaceL ?? 0,
        overflow: splash.overflow,
        unreachable: splash.unreachable,
      }
    : stopFill?.belowCurrent && blend
      ? { ...blend, ok: false, reason: t.mixStopBelow, reasonCode: null }
      : blend;

  const octane = useMemo(() => {
    if (!plan) return 0;
    return estimateOctane({
      currentVolumeL: plan.currentVolumeL,
      baseToAddL: plan.baseToAddL,
      ethanolToAddL: plan.ethanolToAddL,
      currentEthanolPct: currentE,
      baseEthanolPct: baseE,
      ethanolFuelPct: ethE,
      baseOctane: baseOct,
      ethanolOctane: ethOct,
    });
  }, [plan, currentE, baseE, ethE, baseOct, ethOct]);

  const tune = vehicle?.tunes?.find((t) => t.id === tuneId) ?? vehicle?.tunes?.[0];
  const lowBlend = useMemo(() => {
    if (!vehicle) return null;
    return calculateBlend({
      usableCapacityL: usable,
      reserveL: vehicle.reserveL,
      levelMode,
      levelPercent,
      currentVolumeL: displayToLiters(Number(remainDisplay) || 0, unit),
      currentEthanolPct: currentE,
      baseEthanolPct: baseE,
      ethanolFuelPct: ethE,
      targetEthanolPct: 0,
      fillLimitL,
    });
  }, [vehicle, usable, levelMode, levelPercent, remainDisplay, unit, currentE, baseE, ethE, fillLimitL]);

  // Tank size shown in the simplified calculator (the vehicle's stated tank, in the display unit).
  useEffect(() => {
    if (vehicle) setTankDisplay(String(Math.round(litersToDisplay(vehicle.tankCapacityL, unit) * 100) / 100));
  }, [vehicle?.id, unit]);

  // Subtle trim reminder: from what is being typed now, else from the last logged fill of this vehicle.
  const trimNote = useMemo(() => (vehicle ? trimNoteFor(logs, vehicle.id, ltft, stft) : null), [logs, vehicle, ltft, stft]);

  const ecaBias = vehicle?.ecaBias ?? 0;
  const ecaReading = parseTrim(eca);
  const ecaEstimate = ecaReading === null ? null : applyEcaBias(ecaReading, ecaBias);

  if (!vehicle || !blend || !plan) {
    return <EmptyCars />;
  }

  const guardInfo = tune ? blendGuardrailInfo(plan.resultingEthanolPct, tune.minE, tune.maxE, lowBlend?.resultingEthanolPct ?? plan.resultingEthanolPct) : null;
  const guard = guardInfo ? fmt(t[guardInfo.code], { lo: guardInfo.lo, hi: guardInfo.hi, v: guardInfo.resultE.toFixed(1) }) : null;
  const cost =
    settings.showPrices ? plan.baseToAddL * settings.basePricePerL + plan.ethanolToAddL * settings.ethPricePerL : 0;
  const summary = [
    `FlexMix · ${vehicle.name}`,
    tune ? `${t.mixTune}: ${tune.name}` : "",
    fmt(t.shareLinePump, { eth: formatVolume(plan.ethanolToAddL, unit), ethE, base: formatVolume(plan.baseToAddL, unit), baseE }),
    fmt(t.shareLineResult, { result: plan.resultingEthanolPct.toFixed(1), octane: octane.toFixed(1), scale: settings.octaneScale }),
    settings.showPrices && cost > 0 ? fmt(t.shareLineCost, { cost: cost.toFixed(2) }) : "",
    station ? (pumpNo ? fmt(t.shareLineStationPump, { station, pump: pumpNo }) : fmt(t.shareLineStation, { station })) : "",
  ]
    .filter(Boolean)
    .join("\n");

  function logFill() {
    if (!vehicle || !plan || !plan.ok) return;
    tap();
    const log: FillLog = {
      id: newId("fill"),
      vehicleId: vehicle.id,
      createdAt: new Date().toISOString(),
      baseVolumeL: plan.baseToAddL,
      ethVolumeL: plan.ethanolToAddL,
      baseE,
      ethE,
      baseOctane: baseOct,
      ethOctane: ethOct,
      resultE: plan.resultingEthanolPct,
      resultOctane: octane,
      notes: notes.trim(),
      octaneScale: settings.octaneScale,
      cost,
      station: station.trim(),
      pumpNumber: pumpNo.trim(),
      ltft: parseTrim(ltft),
      stft: parseTrim(stft),
      eca: parseTrim(eca),
      tuneName: tune?.name ?? "",
      priorEthanolPct: currentE,
    };
    addLog(log);
    setLastEthanol(vehicle.id, plan.resultingEthanolPct);
    setCurrentE(plan.resultingEthanolPct);
    setLevelPercent(100);
    setRemainDisplay(String(roundDisp(litersToDisplay(usable, unit))));
    setLevelMode("percent");
    setNotes("");
    setSaved(t.mixFillSaved);
    if (settings.reminderEnabled) {
      armReminder(settings.reminderMessage, settings.reminderMinutes);
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission();
      }
    }
  }

  const tester = ethanolFromSeparation(Number(sampleMl) || 0, Number(waterMl) || 0, Number(gasMl) || 0);

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5" title={t.tipCarSelect ?? "Select active vehicle profile"}>
        <span className="text-xs tracking-wide text-muted uppercase">{t.mixVehicle ?? "Vehicle"}</span>
        <select
          className="field"
          value={vehicle.id}
          onChange={(e) => setSelected(e.target.value)}
          title={t.tipCarSelect ?? "Select active vehicle profile"}
        >
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
              {v.make ? ` · ${v.make}` : ""}
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => { tap(); setMixMode("fill"); }} className={chip(mixMode === "fill")} title={t.tipMixFill ?? "Calculate full tank fill quantities"}>{t.mixFillTank ?? "Fill tank"}</button>
        <button type="button" onClick={() => { tap(); setMixMode("splash"); }} className={chip(mixMode === "splash")} title={t.tipMixSplash ?? "Calculate top-off or partial splash/trim blend quantities"}>{t.mixSplashTrim ?? "Splash / trim"}</button>
      </div>

      {simplifyMix && (
        <Field
          label={fmt(t.mixTankSize, { unit })}
          value={tankDisplay}
          onChange={(text) => {
            setTankDisplay(text);
            const liters = tankFromInput(text, unit);
            if (liters !== null) upsertVehicle({ ...vehicle, tankCapacityL: liters });
          }}
        />
      )}

      {!simplifyMix && !!vehicle.tunes?.length && (
        <label className="flex flex-col gap-1.5" title={t.tipMapSelect ?? "Select active tune map and ethanol range"}>
          <span className="text-xs tracking-wide text-muted uppercase">{t.mixTune ?? "Tune"}</span>
          <select
            className="field"
            value={tune?.id ?? ""}
            onChange={(e) => {
              const next = vehicle.tunes.find((t) => t.id === e.target.value);
              setTuneId(e.target.value);
              if (next) setTargetE(next.targetE);
            }}
            title={t.tipMapSelect ?? "Select active tune map and target ethanol range"}
          >
            {vehicle.tunes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · E{t.minE}–{t.maxE}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted">{`${t.mixOctaneApproxPrefix} · ${settings.octaneScale}. ${t.mixOctaneApprox}`}</p>
        </label>
      )}

      <p className={`text-sm text-muted ${simplifyMix ? "hidden" : ""}`}>
        {t.mixUsableTank ?? "Usable tank"} {formatVolume(usable, unit)}
        {vehicle.reserveL > 0 ? ` · ${fmt(t.mixReserveNote, { v: formatVolume(vehicle.reserveL, unit) })}` : ""}
        {vehicle.calibrationOffsetL !== 0
          ? ` · ${fmt(t.mixGaugeOffsetNote, { v: `${vehicle.calibrationOffsetL > 0 ? "+" : ""}${formatVolume(Math.abs(vehicle.calibrationOffsetL), unit)}` })}`
          : ""}
      </p>
      {!simplifyMix && vehicleBrand(vehicle) === "bmw" && <BmwClusterNote />}

      <section className="surface flex flex-col gap-3 p-3">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-semibold">{t.mixCurrentFuel ?? "Current fuel level"}</span>
          <span className="font-mono text-primary">{levelMode === "percent" ? `${levelPercent}%` : formatVolume(blend.currentVolumeL, unit)}</span>
        </div>
        <div role="group" aria-label={t.mixCurrentFuel} className="grid grid-cols-4 gap-1">
          {GAUGE_STOPS.map((stop) => {
            const active = levelMode === "percent" && levelPercent === stop;
            return (
              <button
                key={stop}
                type="button"
                aria-pressed={active}
                aria-label={`${stop}%`}
                title={t.tipGaugePct ?? "Set fuel level using fuel gauge percentage (0-100%)"}
                onClick={() => {
                  tap();
                  setLevelMode("percent");
                  setLevelPercent(stop);
                }}
                className={`h-12 rounded-md border text-sm font-semibold ${
                  active ? "border-primary bg-primary text-primary-fg" : "border-border bg-bg text-fg"
                }`}
              >
                {stop === 100 ? t.mixGaugeFull : stop === 75 ? "¾" : stop === 50 ? "½" : "¼"}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted">
          {t.mixOnBoardPrefix ?? "About"} {formatVolume(blend.currentVolumeL, unit)} {t.mixOnBoardMid ?? "on board · room for"} {formatVolume(blend.spaceL, unit)}
        </p>
        <Toggle on={fineLevel} onClick={() => setFineLevel((v) => !v)}>
          {t.mixFineAdjust}
        </Toggle>
        {fineLevel && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={`h-12 rounded-lg text-sm ${levelMode === "percent" ? "bg-primary text-primary-fg" : "bg-bg text-fg"}`}
                onClick={() => setLevelMode("percent")}
                title={t.tipGaugePct ?? "Set fuel level using fuel gauge percentage (0-100%)"}
              >
                {t.mixGaugePct ?? "Gauge %"}
              </button>
              <button
                type="button"
                className={`h-12 rounded-lg text-sm ${levelMode === "volume" ? "bg-primary text-primary-fg" : "bg-bg text-fg"}`}
                onClick={() => setLevelMode("volume")}
                title={t.tipGaugeVol ?? "Set fuel level using remaining exact volume in tank"}
              >
                {t.mixVolumeLeft ?? "Volume left"} ({unit})
              </button>
            </div>
            {levelMode === "percent" ? (
              <label className="flex flex-col gap-2" title={t.tipGaugeSlider ?? "Adjust current fuel level percentage"}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={levelPercent}
                  onChange={(e) => setLevelPercent(Number(e.target.value))}
                  className="accent-primary h-12 w-full"
                  title={t.tipGaugeSlider ?? "Drag to set fuel gauge percentage"}
                />
                <input
                  className="field"
                  inputMode="decimal"
                  value={levelPercent}
                  onChange={(e) => setLevelPercent(clampNum(e.target.value, 0, 100))}
                  title={t.tipGaugeInput ?? "Type fuel gauge percentage"}
                />
              </label>
            ) : (
              <Field label={fmt(t.mixVolumeRemaining, { unit })} value={remainDisplay} onChange={setRemainDisplay} />
            )}
          </div>
        )}
        {mixMode === "fill" && (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-muted">{t.mixFillModeTitle}</span>
            <div role="group" aria-label={t.mixFillModeTitle} className="grid grid-cols-3 gap-1">
              {(["full", "stop", "custom"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={fillMode === m}
                  onClick={() => {
                    tap();
                    setFillMode(m);
                  }}
                  className={`h-12 rounded-md border px-1 text-xs font-semibold leading-tight ${
                    fillMode === m ? "border-primary bg-primary text-primary-fg" : "border-border bg-bg text-fg"
                  }`}
                >
                  {m === "full" ? t.mixFillModeFull : m === "stop" ? t.mixFillModeStop : t.mixFillModeCustom}
                </button>
              ))}
            </div>
            {fillMode === "stop" && (
              <>
                <div className="grid grid-cols-3 gap-1">
                  {FILL_STOPS.map((stop) => {
                    // a mark at or below what is already on board has nothing to add: dim it (still selectable, explains why)
                    const below = vehicle.reserveL + (stop / 100) * Math.max(0, usable - vehicle.reserveL) <= blend.currentVolumeL + 0.0005;
                    return (
                      <button
                        key={stop}
                        type="button"
                        aria-pressed={fillStop === stop}
                        aria-label={`${stop}%`}
                        onClick={() => {
                          tap();
                          setFillStop(stop);
                        }}
                        className={`h-12 rounded-md border text-sm font-semibold ${
                          fillStop === stop ? "border-primary bg-primary text-primary-fg" : "border-border bg-bg text-fg"
                        } ${below ? "opacity-50" : ""}`}
                      >
                        {stop === 75 ? "¾" : stop === 50 ? "½" : "¼"}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs leading-snug text-muted">{t.mixFillStopHint}</p>
              </>
            )}
            {fillMode === "custom" && (
              <>
                <Field label={fmt(t.mixAddOnly, { unit: unitShort(unit) })} value={partialDisplay} onChange={setPartialDisplay} />
                <p className="text-xs leading-snug text-muted">
                  {fmt(t.mixFillCustomHint, {
                    add: formatVolume(blend.totalFillL, unit),
                    total: formatVolume(blend.currentVolumeL + blend.totalFillL, unit),
                    cap: formatVolume(usable, unit),
                  })}
                </p>
              </>
            )}
          </div>
        )}
        {mixMode === "fill" && !simplifyMix && (
          <div className="flex flex-col gap-2">
            <Toggle on={ladderOpen} onClick={() => setLadderOpen((v) => !v)}>
              {t.mixLadderTitle}
            </Toggle>
            {ladderOpen && (
              <>
                <div role="group" aria-label={t.mixLadderTitle} className="grid grid-cols-2 gap-1">
                  {(["gauge", "volume"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={ladderKind === k}
                      onClick={() => setLadderKind(k)}
                      className={`h-10 rounded-md border text-xs font-semibold ${
                        ladderKind === k ? "border-primary bg-primary text-primary-fg" : "border-border bg-bg text-fg"
                      }`}
                    >
                      {k === "gauge" ? t.mixLadderByGauge : t.mixLadderByVolume}
                    </button>
                  ))}
                </div>
                <p className="text-xs leading-snug text-muted">{t.mixLadderHint}</p>
                <ul className="flex flex-col gap-1.5">
                  {ladder.map((row) => {
                    const blocked = row.belowCurrent || row.overflow;
                    const curPct = Math.min(100, (row.currentVolumeL / Math.max(usable, 0.001)) * 100);
                    const addPct = Math.min(100 - curPct, (row.addL / Math.max(usable, 0.001)) * 100);
                    return (
                      <li key={row.key}>
                        <button
                          type="button"
                          disabled={blocked}
                          onClick={() => applyLadderRow(row)}
                          className="flex w-full flex-col gap-1 rounded-lg border border-border p-2 text-left disabled:opacity-50"
                        >
                          <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                            <span>{row.stop !== null ? ladderStopLabel(row.stop, t.mixGaugeFull) : `+${formatVolume(row.stepL ?? 0, unit, 0)}`}</span>
                            <span className={`font-mono ${row.unreachable && !blocked ? "text-warn" : "text-primary"}`}>
                              {row.belowCurrent ? t.mixLadderAbove : row.overflow ? t.mixLadderNoRoom : `E${row.resultingEthanolPct.toFixed(1)}`}
                            </span>
                          </span>
                          {!blocked && (
                            <>
                              <span className="font-mono text-xs">
                                {fmt(t.mixGaugeAdd, { eth: formatVolume(row.ethanolToAddL, unit), ethE, base: formatVolume(row.baseToAddL, unit) })}
                              </span>
                              <span aria-hidden className="flex h-2 w-full overflow-hidden rounded-full bg-border">
                                <span className="h-full bg-muted/60" style={{ width: `${curPct}%` }} />
                                <span className="h-full bg-primary" style={{ width: `${addPct}%` }} />
                              </span>
                              <span className="flex justify-between gap-2 text-xs text-muted">
                                <span>{fmt(t.mixLadderTankEnds, { v: formatVolume(row.currentVolumeL + row.addL, unit) })}</span>
                                {row.unreachable && <span className="text-warn">{t.mixLadderOff}</span>}
                              </span>
                            </>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        )}
        {mixMode === "splash" && (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={chip(splashKind === "ethanol")} onClick={() => setSplashKind("ethanol")}>{t.mixAlreadyEth}</button>
              <button type="button" className={chip(splashKind === "base")} onClick={() => setSplashKind("base")}>{t.mixAlreadyBase}</button>
            </div>
            <Field label={fmt(t.mixAlreadyPumped, { unit: unitShort(unit) })} value={splashDisplay} onChange={setSplashDisplay} />
          </div>
        )}
      </section>

      <div className={simplifyMix ? "flex flex-col gap-3" : "grid grid-cols-2 gap-3"}>
        <div className={simplifyMix ? "order-1" : "contents"}>
          <NumField label={t.mixTankE ?? "Tank ethanol %"} value={currentE} onChange={setCurrentE} max={100} title={t.tipTankE ?? "Current ethanol percentage in your fuel tank"} />
        </div>
        <div className={simplifyMix ? "order-4" : "contents"}>
          <NumField label={t.mixTargetE ?? "Target ethanol % (custom)"} value={targetE} onChange={setTargetE} max={100} title={t.tipTargetE ?? "Target ethanol percentage for your tune"} />
        </div>
        <div className={`flex flex-col gap-1.5 text-sm ${simplifyMix ? "order-2" : ""}`} title={t.tipBaseE ?? "Base fuel ethanol percentage (e.g. E0, E10 pump gas)"}>
          <span className="text-muted">{t.mixBasePumpE ?? "Base pump E%"}</span>
          <div className="flex gap-2">
            <select
              className="field w-28 shrink-0 font-mono"
              aria-label="Base pump E% preset"
              title={t.tipBaseE ?? "Select common base fuel ethanol percentage"}
              value={[0, 5, 10, 15].includes(baseE) ? String(baseE) : "custom"}
              onChange={(e) => {
                const val = e.target.value;
                if (val !== "custom") {
                  setBaseE(Number(val));
                }
              }}
            >
              <option value="0">E0</option>
              <option value="5">E5</option>
              <option value="10">E10</option>
              <option value="15">E15</option>
              <option value="custom">{t.custom}</option>
            </select>
            <input
              className="field font-mono flex-1"
              aria-label="Base pump E% manual override"
              title={t.tipBaseECustom ?? "Enter custom base fuel ethanol percentage"}
              inputMode="decimal"
              value={Number.isFinite(baseE) ? baseE : 0}
              onChange={(e) => setBaseE(clampNum(e.target.value, 0, 100))}
            />
          </div>
        </div>
        <div className={`flex flex-col gap-1.5 text-sm ${simplifyMix ? "order-3" : ""}`} title={t.tipEthE ?? "Ethanol fuel percentage (e.g. E85 / E98 source fuel)"}>
          <span className="text-muted">{t.mixEthPumpE ?? "Ethanol pump E%"}</span>
          <div className="flex gap-2">
            <select
              className="field w-28 shrink-0 font-mono"
              aria-label="Ethanol pump E% preset"
              title={t.tipEthE ?? "Select common ethanol fuel percentage"}
              value={[51, 60, 70, 85, 98].includes(ethE) ? String(ethE) : "custom"}
              onChange={(e) => {
                const val = e.target.value;
                if (val !== "custom") {
                  setEthE(Number(val));
                }
              }}
            >
              <option value="51">E51</option>
              <option value="60">E60</option>
              <option value="70">E70</option>
              <option value="85">E85</option>
              <option value="98">E98</option>
              <option value="custom">{t.custom}</option>
            </select>
            <input
              className="field font-mono flex-1"
              aria-label="Ethanol pump E% manual override"
              title={t.tipEthECustom ?? "Enter custom ethanol source fuel percentage"}
              inputMode="decimal"
              value={Number.isFinite(ethE) ? ethE : 0}
              onChange={(e) => setEthE(clampNum(e.target.value, 0, 100))}
            />
          </div>
        </div>
        <div className={`flex flex-col gap-1.5 text-sm ${simplifyMix ? "hidden" : ""}`} title={t.tipBaseOct ?? "Base fuel octane rating"}>
          <span className="text-muted">{t.mixBaseOct ?? "Base octane"} ({settings.octaneScale})</span>
          <div className="flex gap-2">
            <select
              className="field w-28 shrink-0 font-mono"
              aria-label="Base octane preset"
              title={t.tipBaseOct ?? "Select preset base fuel octane"}
              value={allBaseOptions.some((p) => Math.abs(p - baseOct) < 0.1) ? String(allBaseOptions.find((p) => Math.abs(p - baseOct) < 0.1)) : "custom"}
              onChange={(e) => {
                const val = e.target.value;
                if (val !== "custom") {
                  setBaseOct(Number(val));
                }
              }}
            >
              <optgroup label={t.octanePumpGroup}>
                {baseOptgroups.pump.map((p) => (
                  <option key={p} value={p}>
                    {baseOctaneLabel(p, regionLabel, { pump: true })}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t.octaneRaceGroup}>
                {baseOptgroups.race.map((p) => (
                  <option key={p} value={p}>
                    {Number.isInteger(p) ? p : p.toFixed(0)}
                  </option>
                ))}
              </optgroup>
              <option value="custom">{t.custom}</option>
            </select>
            <input
              className="field font-mono flex-1"
              aria-label="Base octane manual override"
              title={t.tipBaseOctCustom ?? "Enter custom base fuel octane"}
              inputMode="decimal"
              value={Number.isFinite(baseOct) ? Math.round(baseOct) : 0}
              onChange={(e) => setBaseOct(clampNum(e.target.value, 0, 130))}
            />
          </div>
        </div>
        <div className={`flex flex-col gap-1.5 text-sm ${simplifyMix ? "hidden" : ""}`} title={t.tipEthOct ?? "Ethanol fuel octane rating"}>
          <span className="text-muted">{t.mixEthOct ?? "Ethanol octane"} ({settings.octaneScale})</span>
          <div className="flex gap-2">
            <select
              className="field w-28 shrink-0 font-mono"
              aria-label="Ethanol octane preset"
              title={t.tipEthOct ?? "Select preset ethanol octane"}
              value={allEthOptions.some((p) => Math.abs(p - ethOct) < 0.1) ? String(allEthOptions.find((p) => Math.abs(p - ethOct) < 0.1)) : "custom"}
              onChange={(e) => {
                const val = e.target.value;
                if (val !== "custom") {
                  setEthOct(Number(val));
                }
              }}
            >
              <optgroup label={t.octanePumpGroup}>
                {ethOptgroups.pump.map((p) => (
                  <option key={p} value={p}>
                    {Number.isInteger(p) ? p : p.toFixed(0)}
                    {regionLabel.toLowerCase().match(/au|uk|eu|th|jp|br/) && p === 105 ? " (E85)" : ""}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t.octaneRaceGroup}>
                {ethOptgroups.race.map((p) => (
                  <option key={p} value={p}>
                    {Number.isInteger(p) ? p : p.toFixed(0)}
                  </option>
                ))}
              </optgroup>
              <option value="custom">{t.custom}</option>
            </select>
            <input
              className="field font-mono flex-1"
              aria-label="Ethanol octane manual override"
              title={t.tipEthOctCustom ?? "Enter custom ethanol octane"}
              inputMode="decimal"
              value={Number.isFinite(ethOct) ? Math.round(ethOct) : 0}
              onChange={(e) => setEthOct(clampNum(e.target.value, 0, 130))}
            />
          </div>
        </div>
      </div>

      {!simplifyMix && (
        <div className="flex flex-wrap gap-2">
          {[20, 30, 40, 50, 85].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setTargetE(n)}
              className={`h-12 min-w-16 rounded-full px-3 text-sm ${
                targetE === n ? "bg-primary text-primary-fg" : "border border-border bg-surface"
              }`}
            >
              E{n}
            </button>
          ))}
        </div>
      )}

      {!simplifyMix && settings.seasonalNote && (
        <p className="text-sm leading-snug text-muted">{settings.seasonalNote}</p>
      )}

      {!plan.ok && plan.reason && (
        <div className="flex gap-3 rounded-xl border border-warn/50 bg-warn/10 px-3 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" />
          <p>{reasonText(plan.reasonCode, plan.reason, t)}</p>
        </div>
      )}
      {guard && (
        <div className="flex gap-3 rounded-xl border border-warn/50 bg-warn/10 px-3 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" />
          <p>{guard}</p>
        </div>
      )}

      <section className={`grid grid-cols-2 gap-3 ${simplifyMix ? "hidden" : ""}`}>
        <ResultCard kicker={t.mixPumpEth ?? "Pump ethanol"} value={formatVolume(plan.ethanolToAddL, unit)} />
        <ResultCard kicker={t.mixPumpBase ?? "Pump base"} value={formatVolume(plan.baseToAddL, unit)} />
        <ResultCard kicker={t.mixTotalFill ?? "Total fill"} value={formatVolume(plan.totalFillL, unit)} />
        <ResultCard kicker={t.mixResultingE ?? "Resulting E%"} value={`E${plan.resultingEthanolPct.toFixed(1)}`} />
        <div className="surface col-span-2 p-4">
          <p className="text-xs tracking-wide text-muted uppercase">{t.mixEstOct ?? "Estimated octane"}</p>
          <p className="font-mono text-4xl text-primary">{octane.toFixed(1)}</p>
          <p className="text-xs text-muted">{`${t.mixOctaneApproxPrefix} · ${settings.octaneScale}. ${t.mixOctaneApprox}`}</p>
        </div>
        {settings.showPrices && !simplifyMix && (
          <div className="surface col-span-2 p-4">
            <p className="text-xs tracking-wide text-muted uppercase">{t.mixEstCost ?? "Estimated cost"}</p>
            <p className="font-mono text-3xl">{cost.toFixed(2)}</p>
          </div>
        )}
      </section>

      {simplifyMix && (
        <section className="surface flex flex-col gap-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="font-mono text-lg leading-snug">
              {fmt(t.mixGaugeAdd, { eth: formatVolume(plan.ethanolToAddL, unit), ethE, base: formatVolume(plan.baseToAddL, unit) })}
            </p>
            {plan.ok && <span className="shrink-0 rounded-full bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary">{t.mixGaugeOnTarget}</span>}
          </div>
          {mixMode === "splash" && (
            <p className="font-mono text-xs text-muted">
              {fmt(t.mixGaugeStill, {
                v: formatVolume(Math.max(0, splashKind === "ethanol" ? plan.baseToAddL : plan.ethanolToAddL), unit),
                fuel: splashKind === "ethanol" ? t.mixGaugeBaseWord : `E${ethE}`,
              })}
            </p>
          )}
          <p className="font-mono text-sm text-primary">{fmt(t.mixGaugeResultE, { v: plan.resultingEthanolPct.toFixed(1) })}</p>
        </section>
      )}

      {!simplifyMix && (
        <button type="button" className="h-12 rounded-xl border border-border text-sm" onClick={() => setShowTester((v) => !v)}>
          {showTester ? (t.mixHideTester ?? "Hide ethanol tester") : (t.mixShowTester ?? "Test kit / ethanol tester")}
        </button>
      )}
      {!simplifyMix && showTester && (
        <section className="surface flex flex-col gap-3 p-3">
          <p className="text-sm text-muted">
            {t.mixTesterHelp}
          </p>
          <div className="grid grid-cols-3 gap-2">
            <Field label={t.mixSample} value={sampleMl} onChange={setSampleMl} />
            <Field label={t.mixWater} value={waterMl} onChange={setWaterMl} />
            <Field label={t.mixGasLayer} value={gasMl} onChange={setGasMl} />
          </div>
          <p className="text-sm">{testerNote(tester, t)}</p>
          {tester.ok && (
            <button type="button" className="h-12 rounded-lg bg-primary text-primary-fg" onClick={() => { tap(); setEthE(tester.ethanolPct); }}>
              {fmt(t.mixUseEth, { v: tester.ethanolPct.toFixed(1) })}
            </button>
          )}
        </section>
      )}

      <div className={`grid grid-cols-2 gap-2 ${simplifyMix ? "hidden" : ""}`}>
        <Field label={t.mixStation ?? "Station"} value={station} onChange={setStation} />
        <Field label={t.mixPumpNo ?? "Pump #"} value={pumpNo} onChange={setPumpNo} />
        {!settings.simplifyMix && (
          <>
            <Field label={t.ltftLabel ?? "LTFT %"} value={ltft} onChange={setLtft} />
            <Field label={t.stftLabel ?? "STFT %"} value={stft} onChange={setStft} />
            <Field label={t.ecaSensorLabel ?? "ECA / sensor E%"} value={eca} onChange={setEca} />
          </>
        )}
      </div>
      {!settings.simplifyMix && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-sm" title={t.vehEcaBiasHint}>
            <span className="text-muted">{t.ecaBiasLabel}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={t.ecaBiasDown}
                className="h-10 w-10 rounded-lg border border-border text-lg"
                onClick={() => {
                  tap();
                  upsertVehicle({ ...vehicle, ecaBias: clampEcaBias(ecaBias - 1) });
                }}
              >
                −
              </button>
              <span className="w-16 text-center font-mono">{signed(ecaBias)}</span>
              <button
                type="button"
                aria-label={t.ecaBiasUp}
                className="h-10 w-10 rounded-lg border border-border text-lg"
                onClick={() => {
                  tap();
                  upsertVehicle({ ...vehicle, ecaBias: clampEcaBias(ecaBias + 1) });
                }}
              >
                +
              </button>
            </div>
          </div>
          {ecaEstimate !== null && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border p-2 text-xs">
              <span className="text-muted">{fmt(t.ecaEstimateLine, { e: ecaEstimate.toFixed(1), eca: ecaReading ?? 0, bias: signed(ecaBias) })}</span>
              <button
                type="button"
                className="h-9 shrink-0 rounded-lg border border-border px-2 font-semibold text-primary"
                onClick={() => {
                  tap();
                  setCurrentE(ecaEstimate);
                }}
              >
                {t.ecaUseAsTank}
              </button>
            </div>
          )}
          {trimNote?.alert && (
            <p role="status" className="text-xs leading-snug text-warn">
              {trimNote.source === "last" ? `${t.trimReminderLast} ` : ""}
              {trimNote.alert.kind === "high"
                ? fmt(t.trimReminderHigh, { name: trimNote.alert.name, v: signed(trimNote.alert.value) })
                : fmt(t.trimReminderShift, { d: trimNote.alert.delta, from: signed(trimNote.alert.from), to: signed(trimNote.alert.to) })}
            </p>
          )}
        </div>
      )}
      {!simplifyMix && <Field label={t.mixNotes ?? "Notes (optional)"} value={notes} onChange={setNotes} />}

      <button
        type="button"
        className={`h-12 rounded-xl border border-border ${simplifyMix ? "hidden" : ""}`}
        onClick={() => { tap(); void shareSummary(summary); }}
        title={t.tipShare ?? "Share your blend calculation and station notes via system share sheet or clipboard"}
      >
        {t.mixShareFill ?? "Share fill"}
      </button>
      <button
        type="button"
        className={`h-12 rounded-xl border border-border ${settings.keepAwake ? "bg-primary text-primary-fg" : ""} ${simplifyMix ? "hidden" : ""}`}
        onClick={() => { tap(); useFlexStore.getState().updateSettings({ keepAwake: !settings.keepAwake }); }}
        title={t.tipWakeLock ?? "Prevent screen from dimming or locking while at the fuel pump"}
      >
        {settings.keepAwake ? (t.mixKeepAwakeOn ?? "Screen staying awake") : (t.mixKeepAwakeOff ?? "Keep screen awake")}
      </button>
      <button
        type="button"
        disabled={!plan.ok}
        onClick={logFill}
        className="h-14 rounded-xl bg-primary text-base font-semibold text-primary-fg disabled:opacity-40"
        title={plan.ok ? t.tipLogFill : t.tipLogFillBlocked}
      >
        {t.mixLogFill ?? "Log this fill"}
      </button>
      {saved && <p className="text-sm text-primary">{saved}</p>}
    </div>
  );
}

function ResultCard({ kicker, value }: { kicker: string; value: string }) {
  return (
    <div className="surface p-4">
      <p className="text-xs tracking-wide text-muted uppercase">{kicker}</p>
      <p className="font-mono text-2xl leading-tight">{value}</p>
    </div>
  );
}

function VehiclesTab() {
  const settings = useFlexStore((s) => s.settings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  const vehicles = useFlexStore((s) => s.vehicles);
  const upsert = useFlexStore((s) => s.upsertVehicle);
  const remove = useFlexStore((s) => s.deleteVehicle);
  const unit = useFlexStore((s) => s.settings.volumeUnit);
  const selectedId = useFlexStore((s) => s.selectedVehicleId);
  const [editing, setEditing] = useState<Vehicle | null>(null);

  function startNew() {
    setEditing({
      id: newId("veh"),
      name: "",
      make: "",
      model: "",
      year: "",
      tankCapacityL: 60,
      calibrationOffsetL: 0,
      reserveL: 0,
      defaultBaseE: 10,
      defaultBaseOctane: unit ? 91 : 91,
      defaultEthE: 85,
      defaultEthOctane: 105,
      defaultTargetE: 30,
      lastEthanolPct: 10,
      ecaBias: 0,
      tunes: defaultTunes(),
      activeTuneId: "tune-e30",
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <button type="button" onClick={startNew} className="flex h-14 items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-fg">
        <Plus className="size-5" /> {t.carAdd ?? "Add vehicle"}
      </button>
      {vehicles.length === 0 && <EmptyCars />}
      {vehicles.map((v) => (
        <article key={v.id} className="surface flex flex-col gap-2 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{v.name || t.vehUntitled}</h2>
              <p className="text-sm text-muted">
                {[v.year, v.make, v.model].filter(Boolean).join(" ") || (t.vehNoMake ?? "No make listed")}
              </p>
            </div>
            <p className="font-mono text-sm text-primary">E{v.defaultTargetE}</p>
          </div>
          <p className="text-sm text-muted">
            {fmt(t.vehTankSummary, { tank: formatVolume(usableCapacityL(v.tankCapacityL, v.calibrationOffsetL), unit), e: v.lastEthanolPct })}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="h-12 rounded-lg border border-border" onClick={() => setEditing(v)}>
              {t.edit}
            </button>
            <button
              type="button"
              className="flex h-12 items-center justify-center gap-2 rounded-lg border border-warn/40 text-warn"
              onClick={() => {
                if (window.confirm(fmt(t.vehDeleteConfirm, { name: v.name || t.vehThisVehicle }))) remove(v.id);
              }}
            >
              <Trash2 className="size-4" /> {t.delete ?? "Delete"}
            </button>
          </div>
        </article>
      ))}
      <ClusterMenuCard highlight={vehicleBrand(vehicles.find((v) => v.id === selectedId) ?? vehicles[0] ?? {})} />
      {editing && (
        <VehicleForm
          initial={editing}
          unit={unit}
          onCancel={() => setEditing(null)}
          onSave={(v) => {
            upsert(v);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function VehicleForm({
  initial,
  unit,
  onSave,
  onCancel,
}: {
  initial: Vehicle;
  unit: VolumeUnit;
  onSave: (v: Vehicle) => void;
  onCancel: () => void;
}) {
  const language = useFlexStore((st) => st.settings.language);
  const t = translations[resolveLang(language ?? "auto")];
  const [v, setV] = useState(initial);
  const set = (patch: Partial<Vehicle>) => setV((cur) => ({ ...cur, ...patch }));
  // Preset picker state is UI-only; choosing a model just calls set() with tank / reserve / gauge offset.
  const activeRegion = useFlexStore((st) => st.settings.activeRegion);
  const initialPreset = initial.presetId ? findVehiclePreset(initial.presetId) : null;
  const [presetMakeId, setPresetMakeId] = useState(initialPreset?.make.id ?? "");
  const [presetId, setPresetId] = useState(initialPreset?.preset.id ?? "");
  const [presetRegion, setPresetRegion] = useState<PresetRegion>(() => presetRegionFor(activeRegion));
  const presetMake = VEHICLE_PRESETS.find((m) => m.id === presetMakeId);
  const preset = presetMake?.presets.find((p) => p.id === presetId);
  const resolvedPreset = preset ? resolvePreset(preset, presetRegion) : null;
  const regionName = (r: PresetRegion) => (r === "global" ? t.presetRegionGlobal : PRESET_REGION_CODES[r]);
  const tankDisp = roundDisp(litersToDisplay(v.tankCapacityL, unit));
  const offDisp = roundDisp(litersToDisplay(Math.abs(v.calibrationOffsetL), unit));
  const resDisp = roundDisp(litersToDisplay(v.reserveL, unit));
  const sign = v.calibrationOffsetL < 0 ? -1 : 1;

  return (
    <form
      className="surface flex flex-col gap-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.name.trim()) return;
        onSave({ ...v, name: v.name.trim() });
      }}
    >
      <h2 className="text-lg font-semibold">{initial.name ? (t.vehEditTitle ?? "Edit vehicle") : (t.vehNewTitle ?? "New vehicle")}</h2>
      <Field label={t.vehName ?? "Name / nickname"} value={v.name} onChange={(name) => set({ name })} />
      <div className="grid grid-cols-3 gap-2">
        <Field label={t.vehMake} value={v.make} onChange={(make) => set({ make })} />
        <Field label={t.vehModel} value={v.model} onChange={(model) => set({ model })} />
        <Field label={t.vehYear} value={v.year} onChange={(year) => set({ year })} />
      </div>
      <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">{t.presetMakeLabel}</span>
            <select
              className="field"
              value={presetMakeId}
              onChange={(e) => {
                setPresetMakeId(e.target.value);
                setPresetId("");
                set({ presetId: undefined }); // no model chosen yet in the new make
              }}
            >
              <option value="">{t.presetCustom}</option>
              {VEHICLE_PRESETS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id === "domestic" ? t.presetMakeDomestic : m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">{t.presetModelLabel}</span>
            <select
              className="field"
              value={presetId}
              disabled={!presetMake}
              onChange={(e) => {
                const id = e.target.value;
                setPresetId(id);
                const chosen = presetMake?.presets.find((p) => p.id === id);
                // presetId is bookkeeping (brand notes only); the preset's own fields stay tank / reserve / offset
                set(chosen ? { ...presetDefaults(chosen, presetRegion), presetId: chosen.id } : { presetId: undefined });
              }}
            >
              <option value="">{t.presetChoose}</option>
              {presetMake?.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.years ? `${p.label} (${p.years})` : p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">{t.presetRegionLabel}</span>
          <select
            className="field"
            value={presetRegion}
            onChange={(e) => {
              const region = e.target.value as PresetRegion;
              setPresetRegion(region);
              if (preset) set(presetDefaults(preset, region)); // re-apply this model's figures for the new region
            }}
          >
            {PRESET_REGIONS.map((r) => (
              <option key={r} value={r}>
                {regionName(r)}
              </option>
            ))}
          </select>
        </label>
        {preset && resolvedPreset ? (
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`rounded-full px-2 py-0.5 font-semibold ${
                  resolvedPreset.sourceType === "owner-verified" ? "bg-primary/15 text-primary" : "bg-border text-muted"
                }`}
              >
                {resolvedPreset.sourceType === "owner-verified" ? t.presetSourceVerified : t.presetSourceEstimate}
              </span>
              <span className="text-muted">
                {resolvedPreset.applied !== "global"
                  ? fmt(t.presetNoteVariant, { drivetrain: preset.drivetrain, region: regionName(resolvedPreset.applied) })
                  : presetRegion === "global"
                    ? fmt(t.presetNoteGlobal, { drivetrain: preset.drivetrain })
                    : fmt(t.presetNoteFallback, { drivetrain: preset.drivetrain, region: regionName(presetRegion) })}
              </span>
            </div>
            <p className="text-xs leading-snug text-muted">
              {fmt(resolvedPreset.sourceType === "owner-verified" ? t.presetNoteVerified : t.presetNote, {
                tank: formatVolume(resolvedPreset.values.tankCapacityL, unit),
                reserve: formatVolume(resolvedPreset.values.reserveL, unit),
                offset: formatVolume(resolvedPreset.values.calibrationOffsetL, unit),
              })}
            </p>
          </div>
        ) : (
          <p className="text-xs leading-snug text-muted">{t.presetHint}</p>
        )}
        {vehicleBrand({ make: v.make, name: v.name, presetId: v.presetId }) === "bmw" && <BmwClusterNote />}
      </div>
      <Field
        label={`${t.vehStatedTank ?? "Stated tank"} (${unit})`}
        value={String(tankDisp)}
        onChange={(raw) => set({ tankCapacityL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-muted">{t.vehCalOffset ?? "Calibration offset"} ({unit})</span>
        <div className="grid grid-cols-[auto_1fr] gap-2">
          <button
            type="button"
            className="h-12 w-14 rounded-lg border border-border font-mono"
            onClick={() => set({ calibrationOffsetL: -Math.abs(v.calibrationOffsetL || 0) || -displayToLiters(1, unit) })}
          >
            {sign < 0 ? "−" : "+"}
          </button>
          <input
            className="field"
            inputMode="decimal"
            value={offDisp}
            onChange={(e) => {
              const mag = displayToLiters(Number(e.target.value) || 0, unit);
              set({ calibrationOffsetL: sign * mag });
            }}
          />
        </div>
        <span className="text-xs text-muted">{t.vehCalHint}</span>
      </label>
      <Field
        label={`${t.vehReserve ?? "Reserve at empty gauge"} (${unit})`}
        value={String(resDisp)}
        onChange={(raw) => set({ reserveL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumField label={t.vehDefBaseE} value={v.defaultBaseE} onChange={(n) => set({ defaultBaseE: n })} max={100} />
        <NumField label={t.mixBaseOct} value={Math.round(v.defaultBaseOctane)} onChange={(n) => set({ defaultBaseOctane: n })} max={130} />
        <NumField label={t.vehDefEthE} value={v.defaultEthE} onChange={(n) => set({ defaultEthE: n })} max={100} />
        <NumField label={t.mixEthOct} value={Math.round(v.defaultEthOctane)} onChange={(n) => set({ defaultEthOctane: n })} max={130} />
        <NumField label={t.vehDefTargetE} value={v.defaultTargetE} onChange={(n) => set({ defaultTargetE: n })} max={100} />
        <NumField label={t.vehKnownTankE} value={v.lastEthanolPct} onChange={(n) => set({ lastEthanolPct: n })} max={100} />
      </div>
      <div className="flex flex-col gap-1">
        <BiasField label={t.vehEcaBias} value={v.ecaBias ?? 0} onChange={(n) => set({ ecaBias: n })} />
        <span className="text-xs text-muted">{t.vehEcaBiasHint}</span>
      </div>
      <TuneEditor
        tunes={v.tunes?.length ? v.tunes : defaultTunes()}
        activeTuneId={v.activeTuneId || "tune-e30"}
        onChange={(tunes, activeTuneId) => set({ tunes, activeTuneId })}
      />
      <button type="submit" className="h-14 rounded-xl bg-primary font-semibold text-primary-fg">
        {t.carSave ?? "Save vehicle"}
      </button>
      <button type="button" onClick={onCancel} className="h-12 text-sm text-muted">
        {t.cancel}
      </button>
    </form>
  );
}
function TuneEditor({
  tunes,
  activeTuneId,
  onChange,
}: {
  tunes: Tune[];
  activeTuneId: string;
  onChange: (tunes: Tune[], activeTuneId: string) => void;
}) {
  const settings = useFlexStore((s) => s.settings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  const [draftId, setDraftId] = useState<string | null>(null);

  function addTune() {
    const id = newId("tune");
    const next: Tune = { id, name: "New map", targetE: 30, minE: 25, maxE: 35, notes: "" };
    onChange([...tunes, next], activeTuneId || id);
    setDraftId(id);
  }

  function updateTune(id: string, patch: Partial<Tune>) {
    onChange(
      tunes.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      activeTuneId,
    );
  }

  function removeTune(id: string) {
    if (tunes.length <= 1) return;
    const next = tunes.filter((t) => t.id !== id);
    const nextActive = activeTuneId === id ? next[0].id : activeTuneId;
    onChange(next, nextActive);
    if (draftId === id) setDraftId(null);
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">{t.carTunesTitle}</h3>
        <button type="button" className="text-sm text-primary" onClick={addTune}>
          + {t.carAddTune}
        </button>
      </div>
      <ul className="flex flex-col gap-2">
        {tunes.map((tune) => (
          <li key={tune.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="active-tune"
                checked={activeTuneId === tune.id}
                onChange={() => onChange(tunes, tune.id)}
                className="size-4"
                aria-label={`Active tune ${tune.name}`}
              />
              <button
                type="button"
                className="flex-1 text-left text-sm font-medium"
                onClick={() => setDraftId(draftId === tune.id ? null : tune.id)}
              >
                {tune.name || t.vehUntitled} · E{tune.targetE}
                <span className="text-muted"> ({tune.minE}–{tune.maxE})</span>
              </button>
              <button
                type="button"
                className="text-xs text-warn disabled:opacity-40"
                disabled={tunes.length <= 1}
                onClick={() => removeTune(tune.id)}
              >
                {t.delete}
              </button>
            </div>
            {draftId === tune.id && (
              <div className="grid grid-cols-2 gap-2">
                <Field label={t.name} value={tune.name} onChange={(name) => updateTune(tune.id, { name })} />
                <NumField label={t.tuneTargetE} value={tune.targetE} onChange={(n) => updateTune(tune.id, { targetE: n })} max={100} />
                <NumField label={t.tuneMinE} value={tune.minE} onChange={(n) => updateTune(tune.id, { minE: n })} max={100} />
                <NumField label={t.tuneMaxE} value={tune.maxE} onChange={(n) => updateTune(tune.id, { maxE: n })} max={100} />
                <div className="col-span-2">
                  <Field label={t.notes} value={tune.notes} onChange={(notes) => updateTune(tune.id, { notes })} />
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">{t.tuneEditorHint}</p>
    </div>
  );
}

function HistoryTab() {
  const settings = useFlexStore((s) => s.settings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  const logs = useFlexStore((s) => s.logs);
  const vehicles = useFlexStore((s) => s.vehicles);
  const unit = useFlexStore((s) => s.settings.volumeUnit);
  const updateLog = useFlexStore((s) => s.updateLog);
  const deleteLog = useFlexStore((s) => s.deleteLog);
  const [filter, setFilter] = useState<string>("all");
  const [editing, setEditing] = useState<FillLog | null>(null);

  const shown = logs.filter((l) => filter === "all" || l.vehicleId === filter);
  const avg =
    shown.length === 0 ? 0 : shown.reduce((a, l) => a + l.resultE, 0) / shown.length;
  const last = shown[0];

  function exportCsv() {
    const header = [
      "date",
      "vehicle",
      "base_L",
      "ethanol_L",
      "base_E",
      "ethanol_E",
      "result_E",
      "est_octane",
      "octane_scale",
      "notes",
      "tune",
      "ltft_pct",
      "stft_pct",
      "eca_pct",
    ];
    const lines = shown.map((l) => {
      const name = vehicles.find((v) => v.id === l.vehicleId)?.name ?? "Unknown";
      return [
        l.createdAt,
        csv(name),
        l.baseVolumeL,
        l.ethVolumeL,
        l.baseE,
        l.ethE,
        l.resultE,
        l.resultOctane,
        l.octaneScale,
        csv(l.notes),
        csv(l.tuneName ?? ""),
        l.ltft ?? "",
        l.stft ?? "",
        l.eca ?? "",
      ].join(",");
    });
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "flexmix-history.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs tracking-wide text-muted uppercase">{t.logFilter ?? "Filter"}</span>
        <select className="field" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">{t.logAllVehicles ?? "All vehicles"}</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
      <section className="surface grid grid-cols-3 gap-2 p-3 text-center">
        <div>
          <p className="font-mono text-2xl">{shown.length}</p>
          <p className="text-xs text-muted">{t.logFills ?? "Fills"}</p>
        </div>
        <div>
          <p className="font-mono text-2xl">{shown.length ? `E${avg.toFixed(0)}` : "—"}</p>
          <p className="text-xs text-muted">{t.logAvgBlend ?? "Avg blend"}</p>
        </div>
        <div>
          <p className="font-mono text-sm leading-8">{last ? shortDate(last.createdAt) : "—"}</p>
          <p className="text-xs text-muted">{t.logLastFill ?? "Last fill"}</p>
        </div>
      </section>
      <button type="button" disabled={shown.length === 0} onClick={exportCsv} className="h-12 rounded-xl border border-border disabled:opacity-40">
        {t.logExportCsv ?? "Export CSV"}
      </button>
      {shown.length > 1 && (
        <section className="surface p-3">
          <h2 className="mb-2 text-sm font-semibold">{t.logEthanolTrend}</h2>
          <Suspense fallback={<p className="text-sm text-muted">{t.logLoadingChart}</p>}>
            <EthanolTrendChart
              points={[...shown].reverse().slice(-24).map((l) => ({
                t: shortDate(l.createdAt),
                e: Math.round(l.resultE * 10) / 10,
              }))}
            />
          </Suspense>
        </section>
      )}
      {shown.length === 0 && (
        <p className="py-8 text-center text-sm text-muted">{t.logEmpty ?? "No fill-ups yet. Log one from Mix."}</p>
      )}
      {shown.map((l) => {
        const name = vehicles.find((v) => v.id === l.vehicleId)?.name ?? t.logRemovedVehicle;
        return (
          <article key={l.id} className="surface flex flex-col gap-1 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">{name}</h2>
              <time className="text-xs text-muted">{new Date(l.createdAt).toLocaleString()}</time>
            </div>
            <p className="font-mono text-sm">
              {fmt(t.logBaseEth, { base: formatVolume(l.baseVolumeL, unit), eth: formatVolume(l.ethVolumeL, unit) })}
            </p>
            <p className="text-sm">
              {t.logPumps} E{l.baseE} / E{l.ethE} → <span className="text-primary">E{l.resultE.toFixed(1)}</span>
              {" · "}{t.logEst} {l.resultOctane.toFixed(1)} {l.octaneScale}
            </p>
            {tunerLine(l, t.mixTune) && <p className="font-mono text-xs text-muted">{tunerLine(l, t.mixTune)}</p>}
            {l.notes && <p className="text-sm text-muted">{l.notes}</p>}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" className="h-12 rounded-lg border border-border" onClick={() => setEditing(l)}>
                {t.edit}
              </button>
              <button
                type="button"
                className="h-12 rounded-lg border border-warn/40 text-warn"
                onClick={() => {
                  if (window.confirm(t.logDeleteConfirm)) deleteLog(l.id);
                }}
              >
                {t.delete}
              </button>
            </div>
          </article>
        );
      })}
      {editing && (
        <LogEditor
          log={editing}
          unit={unit}
          onCancel={() => setEditing(null)}
          onSave={(log) => {
            updateLog(log);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function LogEditor({
  log,
  unit,
  onSave,
  onCancel,
}: {
  log: FillLog;
  unit: VolumeUnit;
  onSave: (l: FillLog) => void;
  onCancel: () => void;
}) {
  const language = useFlexStore((st) => st.settings.language);
  const t = translations[resolveLang(language ?? "auto")];
  const [draft, setDraft] = useState(log);
  return (
    <form
      className="surface flex flex-col gap-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <h2 className="font-semibold">{t.logEditTitle}</h2>
      <Field
        label={fmt(t.logBaseAdded, { unit })}
        value={String(roundDisp(litersToDisplay(draft.baseVolumeL, unit)))}
        onChange={(raw) => setDraft({ ...draft, baseVolumeL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <Field
        label={fmt(t.logEthAdded, { unit })}
        value={String(roundDisp(litersToDisplay(draft.ethVolumeL, unit)))}
        onChange={(raw) => setDraft({ ...draft, ethVolumeL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumField label={t.logResultE} value={draft.resultE} onChange={(n) => setDraft({ ...draft, resultE: n })} max={100} />
        <NumField label={t.logEstOctane} value={draft.resultOctane} onChange={(n) => setDraft({ ...draft, resultOctane: n })} max={130} />
      </div>
      <Field label={t.notes} value={draft.notes} onChange={(notes) => setDraft({ ...draft, notes })} />
      <button type="submit" className="h-14 rounded-xl bg-primary font-semibold text-primary-fg">
        {t.saveChanges}
      </button>
      <button type="button" className="h-12 text-sm text-muted" onClick={onCancel}>
        {t.cancel}
      </button>
    </form>
  );
}

function SettingsTab() {
  const settings = useFlexStore((s) => s.settings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  const update = useFlexStore((s) => s.updateSettings);
  const setScale = useFlexStore((s) => s.setScale);
  const applyRegion = useFlexStore((s) => s.applyRegion);
  const setActiveRegion = useFlexStore((s) => s.setActiveRegion);
  const unit = settings.volumeUnit;
  const [baseDraft, setBaseDraft] = useState(() =>
    String(roundDisp(convertPricePerLiter(settings.basePricePerL, settings.volumeUnit))),
  );
  const [ethDraft, setEthDraft] = useState(() =>
    String(roundDisp(convertPricePerLiter(settings.ethPricePerL, settings.volumeUnit))),
  );
  useEffect(() => {
    setBaseDraft(String(roundDisp(convertPricePerLiter(useFlexStore.getState().settings.basePricePerL, unit))));
    setEthDraft(String(roundDisp(convertPricePerLiter(useFlexStore.getState().settings.ethPricePerL, unit))));
  }, [unit]);
  const guideNames = {
    cars: t.navCars,
    mix: t.navMix,
    log: t.navLog,
    setup: t.navSetup,
    tester: t.mixShowTester,
    logfill: t.mixLogFill,
    fill: t.mixFillTank,
    splash: t.mixSplashTrim,
  };

  // ---- backup / restore (vehicles, fill logs, pump logs; settings are left alone) ----
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const backupInput = useRef<HTMLInputElement | null>(null);
  const backupMode = useRef<"merge" | "replace">("merge");

  function exportBackup() {
    const { vehicles, logs, pumpLogs } = useFlexStore.getState();
    const exportedAt = new Date().toISOString();
    const payload = { app: "flexmix", version: 1, exportedAt, vehicles, logs, pumpLogs };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flexmix-backup-${exportedAt.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg(fmt(t.setupBackupSaved, { vehicles: vehicles.length, logs: logs.length, pumps: pumpLogs.length }));
  }

  async function importBackup(file: File, mode: "merge" | "replace") {
    try {
      const parsed = parseBackup(JSON.parse(await file.text()), mode === "merge");
      if (!parsed) {
        setBackupMsg(t.setupBackupInvalid);
        return;
      }
      const st = useFlexStore.getState();
      if (mode === "merge") {
        // Default: only adds what is new (same id / same pump key is skipped), so sharing cars or pumps never wipes a garage.
        const r = st.mergeData(parsed);
        setBackupMsg(
          fmt(t.setupBackupMerged, {
            vehicles: r.vehicles.added,
            logs: r.logs.added,
            pumps: r.pumpLogs.added,
            dupes: r.vehicles.duplicates + r.logs.duplicates + r.pumpLogs.duplicates,
          }),
        );
        return;
      }
      const counts = { vehicles: parsed.vehicles.length, logs: parsed.logs.length, pumps: parsed.pumpLogs.length };
      if (!window.confirm(fmt(t.setupBackupConfirm, counts))) return;
      st.replaceAll({ vehicles: parsed.vehicles, logs: parsed.logs, pumpLogs: parsed.pumpLogs, settings: st.settings });
      st.migrate();
      setBackupMsg(fmt(t.setupBackupDone, counts));
    } catch {
      setBackupMsg(t.setupBackupInvalid);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="surface flex flex-col gap-3 p-4" title={t.tipAppearance ?? "Customize appearance and theme"}>
        <h2 className="font-semibold">{t.look}</h2>
        <div className="grid grid-cols-3 gap-2">
          {THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              className={chip(settings.theme === theme.id)}
              title={fmt(t.tipThemeSwitch, { name: theme.label })}
              onClick={() => {
                tap();
                update({ theme: theme.id });
              }}
            >
              {theme.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {ACCENTS.map((accent) => (
            <button
              key={accent.id}
              type="button"
              className={chip(settings.accent === accent.id)}
              title={fmt(t.tipAccentSwitch, { name: accent.label })}
              onClick={() => {
                tap();
                update({ accent: accent.id });
              }}
            >
              <span className="mr-2 inline-block size-3 rounded-full" style={{ background: accent.swatch }} />
              {accent.label}
            </button>
          ))}
        </div>
      </section>

      <section className="surface flex flex-col gap-3 p-4" title={t.tipLanguage ?? "Choose interface language"}>
        <h2 className="font-semibold">{t.language}</h2>
        <select className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-fg" value={settings.language ?? "auto"} onChange={(e) => { const val = e.target.value; if (val === "auto" || isLanguage(val)) { tap(); update({ language: val as LanguageSetting }); } }}>
          <option value="auto">{t.auto}</option>
          {SUPPORTED_LANGUAGES.map((lang) => (<option key={lang} value={lang}>{LANGUAGE_NAMES[lang]}</option>))}
        </select>
      </section>

      <section className="surface flex flex-col gap-3 p-4" title={t.tipRegion ?? "Select geographic region and fuel standards"}>
        <h2 className="font-semibold">{t.region}</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {REGIONS.map((region) => (
            <button
              key={region.id}
              type="button"
              className={chip(settings.activeRegion === region.label || settings.activeRegion === region.id)}
              title={fmt(t.tipRegionApply, { name: region.label })}
              onClick={() => {
                tap();
                setActiveRegion(region.label);
                applyRegion(region.id);
              }}
            >
              {region.label}
            </button>
          ))}
        </div>
        <p className="text-xs leading-snug text-muted">
          {t.setupRegionDesc ?? "Sets the volume unit, octane scale, and the selected car's pump defaults."} {REGIONS.map((r) => r.pumps).join(" · ")}
        </p>
      </section>

      <section className="surface flex flex-col gap-3 p-4" title={t.tipUnits ?? "Configure measurement units and octane scales"}>
        <h2 className="font-semibold">{t.units ?? "Units"}</h2>
        <div className="grid grid-cols-3 gap-2">
          <Toggle on={settings.volumeUnit === "L"} onClick={() => update({ volumeUnit: "L" })} title={t.tipUnitL}>
            {t.unitLitres}
          </Toggle>
          <Toggle on={settings.volumeUnit === "usgal"} onClick={() => update({ volumeUnit: "usgal" })} title={t.tipUnitUsGal}>
            {t.unitUsGal}
          </Toggle>
          <Toggle on={settings.volumeUnit === "ukgal"} onClick={() => update({ volumeUnit: "ukgal" })} title={t.tipUnitUkGal}>
            {t.unitUkGal}
          </Toggle>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Toggle on={settings.octaneScale === "AKI"} onClick={() => setScale("AKI")} title={t.tipScaleAki ?? "Use AKI (Anti-Knock Index / Pump Octane)"}>
            AKI (91/93)
          </Toggle>
          <Toggle on={settings.octaneScale === "RON"} onClick={() => setScale("RON")} title={t.tipScaleRon ?? "Use RON (Research Octane Number)"}>
            RON (95/98)
          </Toggle>
        </div>
        <p className="text-xs leading-snug text-muted">
          {t.setupScaleNote ?? "Switching scales rewrites stored octane with RON ≈ AKI × 1.045. Pump MON is unknown, so this stays an estimate."}
        </p>
      </section>

      <section className="surface flex flex-col gap-3 p-4" title={t.tipPrices ?? "Configure fuel prices per unit volume"}>
        <h2 className="font-semibold">{t.setupPumpPrices ?? "Pump prices"}</h2>
        <Toggle on={settings.showPrices} onClick={() => update({ showPrices: !settings.showPrices })} title={t.tipTogglePrices ?? "Toggle estimated fuel cost display"}>
          {settings.showPrices ? (t.setupCostEstOn ?? "Cost estimate on") : (t.setupCostEstOff ?? "Cost estimate off")}
        </Toggle>
        <Field
          label={`${t.setupBasePricePer ?? "Base price per"} ${unitShort(unit)}`}
          value={baseDraft}
          onChange={(raw) => {
            setBaseDraft(raw);
            update({ basePricePerL: pricePerLiterFromDisplay(Number(raw) || 0, unit) });
          }}
        />
        <Field
          label={`${t.setupEthPricePer ?? "Ethanol price per"} ${unitShort(unit)}`}
          value={ethDraft}
          onChange={(raw) => {
            setEthDraft(raw);
            update({ ethPricePerL: pricePerLiterFromDisplay(Number(raw) || 0, unit) });
          }}
        />
      </section>

      <section className="surface flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t.setupPostFillReminder ?? "Post-fill reminder"}</h2>
        <button
          type="button"
          className={`h-12 rounded-lg ${settings.reminderEnabled ? "bg-primary text-primary-fg" : "border border-border"}`}
          onClick={() => {
            const next = !settings.reminderEnabled;
            update({ reminderEnabled: next });
            if (next && typeof Notification !== "undefined" && Notification.permission === "default") {
              void Notification.requestPermission();
            }
          }}
        >
          {settings.reminderEnabled ? (t.setupReminderOn ?? "Reminder on") : (t.setupReminderOff ?? "Reminder off")}
        </button>
        <div className="grid grid-cols-4 gap-2">
          {DELAYS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => update({ reminderMinutes: m })}
              className={`h-12 rounded-lg text-sm ${
                settings.reminderMinutes === m ? "bg-primary text-primary-fg" : "border border-border"
              }`}
            >
              {m < 60 ? fmt(t.delayMin, { n: m }) : fmt(t.delayHour, { n: m / 60 })}
            </button>
          ))}
        </div>
        <Field
          label={t.setupReminderMessage}
          value={settings.reminderMessage}
          onChange={(reminderMessage) => update({ reminderMessage })}
        />
        <p className="text-xs leading-snug text-muted">
          {t.setupReminderNote}
        </p>
      </section>

      <section className="surface flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t.seasonalNote ?? "Seasonal ethanol note"}</h2>
        <Field
          label={t.setupSeasonalLabel}
          value={settings.seasonalNote}
          onChange={(seasonalNote) => update({ seasonalNote })}
        />
      </section>

      <section className="surface flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t.mixDisplay ?? "Mix Display"}</h2>
        <Toggle on={settings.simplifyMix} onClick={() => update({ simplifyMix: !settings.simplifyMix })}>
          {`${t.simplifyMix} ${settings.simplifyMix ? t.toggleOn : t.toggleOff}`}
        </Toggle>
        <p className="text-xs leading-snug text-muted">
          {t.setupSimplifyDesc ?? "Hides secondary chips, seasonal notes, and price breakdowns on the Mix tab for a cleaner view."}
        </p>
      </section>

      <section className="surface flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t.setupBackupTitle}</h2>
        <p className="text-xs leading-snug text-muted">{t.setupBackupDesc}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="h-12 rounded-lg border border-border text-sm" onClick={() => { tap(); exportBackup(); }}>
            {t.setupBackupExport}
          </button>
          <button
            type="button"
            className="h-12 rounded-lg border border-border text-sm"
            onClick={() => {
              backupMode.current = "merge";
              backupInput.current?.click();
            }}
          >
            {t.setupBackupImport}
          </button>
          <button
            type="button"
            className="col-span-2 h-12 rounded-lg border border-warn/40 text-sm text-warn"
            onClick={() => {
              backupMode.current = "replace";
              backupInput.current?.click();
            }}
          >
            {t.setupBackupReplace}
          </button>
        </div>
        <input
          ref={backupInput}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importBackup(file, backupMode.current);
          }}
        />
        {backupMsg && <p role="status" className="text-sm text-primary">{backupMsg}</p>}
      </section>

      <ClusterMenuCard highlight={null} />

      <details className="surface rounded-2xl p-4 text-sm">
        <summary className="cursor-pointer font-semibold text-primary">{t.faq ?? "Setup & Blending FAQ"}</summary>
        <div className="mt-3 flex flex-col gap-3 text-muted">
          <div>
            <p className="font-medium text-fg">{t.faqBlendTitle ?? "Blend Math & Splash/Trim"}</p>
            <p className="text-xs mt-0.5">
              {t.faqBlendBody}
            </p>
          </div>
          <div>
            <p className="font-medium text-fg">{t.faqOctaneTitle ?? "RON vs. AKI (and MON)"}</p>
            <p className="text-xs mt-0.5">
              {t.faqOctaneBody}
            </p>
          </div>
          <div>
            <p className="font-medium text-fg">{t.faqFuelsTitle ?? "Pump vs. Race Fuels by Region"}</p>
            <p className="text-xs mt-0.5">
              {t.faqFuelsBody}
            </p>
          </div>
          <div>
            <p className="font-medium text-fg">{t.faqLocalTitle ?? "Local Storage & Offline Mode"}</p>
            <p className="text-xs mt-0.5">
              {t.faqLocalBody}
            </p>
          </div>
        </div>
      </details>

      <details className="surface rounded-2xl p-4 text-sm" title={t.guideTitleAttr ?? "Quick Start Guide and detailed walkthrough of the blending workflow"}>
        <summary className="cursor-pointer font-semibold text-primary">{t.quickStart ?? "Quick Start Guide & App Walkthrough"}</summary>
        <div className="mt-3 flex flex-col gap-3 text-muted">
          <div>
            <p className="font-medium text-fg">{t.guideStep1Title ?? "1. Select Your Vehicle & Tune"}</p>
            <p className="text-xs mt-0.5">
              <Rich text={fmt(t.guideStep1Body, guideNames)} />
            </p>
          </div>
          <div>
            <p className="font-medium text-fg">{t.guideStep2Title ?? "2. Input Current Fuel Level & E%"}</p>
            <p className="text-xs mt-0.5">
              <Rich text={fmt(t.guideStep2Body, guideNames)} />
            </p>
          </div>
          <div>
            <p className="font-medium text-fg">{t.guideStep3Title ?? "3. Check Pump Fuels & Octane"}</p>
            <p className="text-xs mt-0.5">
              <Rich text={fmt(t.guideStep3Body, guideNames)} />
            </p>
          </div>
          <div>
            <p className="font-medium text-fg">{t.guideStep4Title ?? "4. Log Fill & Track Trends"}</p>
            <p className="text-xs mt-0.5">
              <Rich text={fmt(t.guideStep4Body, guideNames)} />
            </p>
          </div>
          <div className="border-t border-border pt-3">
            <p className="font-medium text-fg">{t.guideTipsTitle ?? "Detailed Guide & Advanced Tips"}</p>
            <ul className="list-disc pl-4 text-xs mt-1 space-y-1.5">
              <li><Rich text={fmt(t.guideTipCalibration, guideNames)} /></li>
              <li><Rich text={fmt(t.guideTipSplash, guideNames)} /></li>
              <li><Rich text={fmt(t.guideTipTrims, guideNames)} /></li>
              <li><Rich text={fmt(t.guideTipSeasonal, guideNames)} /></li>
              <li><Rich text={fmt(t.guideTipReminder, guideNames)} /></li>
            </ul>
          </div>
        </div>
      </details>
    </div>
  );
}


/** Ethanol / blend choices that are logged by name rather than by octane number. */
const PUMP_BLENDS = ["E85", "E30", "E10", "Race / Other"] as const;
const PUMP_RACE_OTHER = "Race / Other";
const CUSTOM_GRADE = "custom";

const PUMP_STATUSES: { id: PumpStatus; labelKey: "pumpStatusGood" | "pumpStatusTiming" | "pumpStatusBad" | "pumpStatusLowE" }[] = [
  { id: "good", labelKey: "pumpStatusGood" },
  { id: "timing-pull", labelKey: "pumpStatusTiming" },
  { id: "watered-bad", labelKey: "pumpStatusBad" },
  { id: "low-e", labelKey: "pumpStatusLowE" },
];

function pumpFlagged(status: PumpStatus): boolean {
  return status !== "good";
}

function PumpsTab({ onUseInMix }: { onUseInMix: (prefill: MixPrefill) => void }) {
  const settings = useFlexStore((s) => s.settings);
  const pumpLogs = useFlexStore((s) => s.pumpLogs);
  const addPumpLog = useFlexStore((s) => s.addPumpLog);
  const updatePumpLog = useFlexStore((s) => s.updatePumpLog);
  const deletePumpLog = useFlexStore((s) => s.deletePumpLog);
  const t = translations[resolveLang(settings.language ?? "auto")];

  const [stationName, setStationName] = useState("");
  const [pumpNumber, setPumpNumber] = useState("");
  const [suburb, setSuburb] = useState("");
  const regionLabel = settings.activeRegion;
  const scale = settings.octaneScale;
  const presets = useMemo(() => regionBaseOctanePresets(regionLabel, scale), [regionLabel, scale]);
  // grade key: "pump:<n>" | "race:<n>" | "blend:<name>" | "custom"
  const [grade, setGrade] = useState<string>("blend:E85");
  const [customGrade, setCustomGrade] = useState("");
  const [status, setStatus] = useState<PumpStatus>("good");
  const [timingNote, setTimingNote] = useState("");
  const [notes, setNotes] = useState("");
  const [filter, setFilter] = useState<"all" | "avoid" | "clean">("all");
  const vehicles = useFlexStore((s) => s.vehicles);
  const selectedVehicleId = useFlexStore((s) => s.selectedVehicleId);
  const mergePumpLogs = useFlexStore((s) => s.mergePumpLogs);
  const [includeContext, setIncludeContext] = useState(false);
  const [dataMsg, setDataMsg] = useState<string | null>(null);
  const importInput = useRef<HTMLInputElement | null>(null);

  // If the region or RON/AKI scale changes, an octane preset that no longer exists becomes a custom entry
  // (keeps the number the user picked instead of silently switching to a different grade).
  useEffect(() => {
    const m = /^(pump|race):(.+)$/.exec(grade);
    if (!m) return;
    const list = m[1] === "pump" ? presets.pump : presets.race;
    if (!list.includes(Number(m[2]))) {
      setCustomGrade(m[2]);
      setGrade(CUSTOM_GRADE);
    }
  }, [presets, grade]);

  function exportPumps(kind: "csv" | "json") {
    const context = includeContext ? pumpExportContext(settings, vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0]) : null;
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    if (kind === "csv") {
      downloadText(`flexmix-pumps-${day}.csv`, "text/csv;charset=utf-8", pumpLogsToCsv(pumpLogs, context));
    } else {
      const payload = { app: "flexmix", kind: "pump-logs", version: 1, exportedAt: now.toISOString(), ...(context ? { context } : {}), pumpLogs };
      downloadText(`flexmix-pumps-${day}.json`, "application/json", JSON.stringify(payload));
    }
    setDataMsg(fmt(t.pumpExported, { n: pumpLogs.length }));
  }

  async function importPumps(file: File) {
    try {
      if (file.size > 5_000_000) throw new Error("file too large");
      const parsed = parsePumpImport(JSON.parse(await file.text()));
      if (!parsed || (parsed.rows.length === 0 && parsed.invalid > 0)) {
        setDataMsg(t.pumpImportInvalid);
        return;
      }
      const { added, duplicates } = mergePumpLogs(parsed.rows);
      setDataMsg(fmt(t.pumpImportDone, { added, dupes: duplicates, invalid: parsed.invalid }));
    } catch {
      setDataMsg(t.pumpImportInvalid);
    }
  }

  function resolveFuelType(): string {
    const detail = customGrade.trim();
    if (grade.startsWith("pump:")) {
      const n = Number(grade.slice(5));
      return `${scale} ${baseOctaneLabel(n, regionLabel, { pump: true, exact: true })}`;
    }
    if (grade.startsWith("race:")) return `${scale} ${grade.slice(5)} (Race)`; // stored canonically; shown localized by displayFuel()
    if (grade.startsWith("blend:")) {
      const name = grade.slice(6);
      return name === PUMP_RACE_OTHER && detail ? `${name} · ${detail}` : name;
    }
    // custom: a bare number (dot or comma decimal) is a pump rating on the active scale, anything else is logged as typed
    return /^\d+([.,]\d+)?$/.test(detail) ? `${scale} ${detail.replace(",", ".")}` : detail;
  }

  const statusLabel = (id: PumpStatus) => {
    const row = PUMP_STATUSES.find((x) => x.id === id);
    if (!row) return id;
    return t[row.labelKey];
  };

  const priorFlag = pumpLogs.some(
    (row) =>
      pumpFlagged(row.status) &&
      row.stationName.trim().toLowerCase() === stationName.trim().toLowerCase() &&
      row.pumpNumber.trim().toLowerCase() === pumpNumber.trim().toLowerCase() &&
      stationName.trim() !== "",
  );

  const shown = pumpLogs.filter((row) => {
    if (filter === "avoid") return pumpFlagged(row.status);
    if (filter === "clean") return row.status === "good";
    return true;
  });

  function onSave(e: FormEvent) {
    e.preventDefault();
    if (!stationName.trim()) return;
    const fuelType = resolveFuelType();
    if (!fuelType) return;
    tap();
    addPumpLog({
      stationName: stationName.trim(),
      pumpNumber: pumpNumber.trim(),
      suburb: suburb.trim(),
      fuelType,
      status,
      timingNote: timingNote.trim(),
      notes: notes.trim(),
    });
    setTimingNote("");
    setNotes("");
    if (grade === CUSTOM_GRADE || grade === `blend:${PUMP_RACE_OTHER}`) setCustomGrade("");
  }

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t.pumpLogTitle}</h2>
      <form className="surface flex flex-col gap-3 p-4" onSubmit={onSave}>
        <Field label={t.pumpStationLabel} value={stationName} onChange={setStationName} />
        <div className="grid grid-cols-2 gap-2">
          <Field label={t.pumpNumberLabel} value={pumpNumber} onChange={setPumpNumber} />
          <Field label={t.pumpSuburbLabel} value={suburb} onChange={setSuburb} />
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">{t.pumpFuelTypeLabel} · {scale}</span>
          <select className="field" aria-label="Fuel grade" value={grade} onChange={(ev) => setGrade(ev.target.value)}>
            <optgroup label={t.octanePumpGroup}>
              {presets.pump.map((p) => (
                <option key={`pump-${p}`} value={`pump:${p}`}>
                  {scale} {baseOctaneLabel(p, regionLabel, { pump: true, exact: true })}
                </option>
              ))}
            </optgroup>
            <optgroup label={t.octaneRaceGroup}>
              {presets.race.map((p) => (
                <option key={`race-${p}`} value={`race:${p}`}>
                  {scale} {baseOctaneLabel(p, regionLabel, { exact: true })}
                </option>
              ))}
            </optgroup>
            <optgroup label={t.octaneBlendGroup}>
              {PUMP_BLENDS.map((b) => (
                <option key={b} value={`blend:${b}`}>{b === PUMP_RACE_OTHER ? t.pumpRaceOther : b}</option>
              ))}
            </optgroup>
            <option value={CUSTOM_GRADE}>{t.custom}…</option>
          </select>
          {(grade === CUSTOM_GRADE || grade === `blend:${PUMP_RACE_OTHER}`) && (
            <input
              className="field font-mono"
              aria-label="Custom octane or grade"
              placeholder={grade === CUSTOM_GRADE ? fmt(t.pumpCustomPlaceholder, { scale }) : t.pumpRaceDetailPlaceholder}
              inputMode="text"
              required={grade === CUSTOM_GRADE}
              value={customGrade}
              onChange={(ev) => setCustomGrade(ev.target.value)}
            />
          )}
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">{t.pumpStatusLabel}</span>
          <select className="field" value={status} onChange={(ev) => setStatus(ev.target.value as PumpStatus)}>
            {PUMP_STATUSES.map((row) => (
              <option key={row.id} value={row.id}>{t[row.labelKey]}</option>
            ))}
          </select>
        </label>
        <Field label={t.pumpTimingNoteLabel} value={timingNote} onChange={setTimingNote} />
        <Field label={t.notes} value={notes} onChange={setNotes} />
        {priorFlag && (
          <div className="flex gap-3 rounded-xl border border-warn/50 bg-warn/10 px-3 py-3 text-sm">
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" />
            <p>{t.pumpWarningBanner}</p>
          </div>
        )}
        <button type="submit" className="h-14 rounded-xl bg-primary font-semibold text-primary-fg">
          {t.pumpSaveBtn}
        </button>
      </form>

      {pumpLogs.length > 0 && (
        <p className="text-center font-mono text-xs text-muted">
          {fmt(t.pumpSummary, {
            total: pumpLogs.length,
            clean: pumpLogs.filter((row) => !pumpFlagged(row.status)).length,
            flagged: pumpLogs.filter((row) => pumpFlagged(row.status)).length,
          })}
        </p>
      )}

      <div className="grid grid-cols-3 gap-2">
        <button type="button" className={chip(filter === "all")} onClick={() => setFilter("all")}>{t.pumpFilterAll}</button>
        <button type="button" className={chip(filter === "avoid")} onClick={() => setFilter("avoid")}>{t.pumpFilterAvoid}</button>
        <button type="button" className={chip(filter === "clean")} onClick={() => setFilter("clean")}>{t.pumpFilterClean}</button>
      </div>

      {shown.length === 0 && <p className="py-6 text-center text-sm text-muted">{pumpLogs.length === 0 ? t.pumpEmpty : t.pumpEmptyFiltered}</p>}

      {shown.map((row) => (
        <PumpRow
          key={row.id}
          row={row}
          statusLabel={statusLabel(row.status)}
          flagged={pumpFlagged(row.status)}
          copy={t}
          onToggle={() => { tap(); updatePumpLog(row.id, { status: pumpFlagged(row.status) ? "good" : "timing-pull" }); }}
          onDelete={() => { if (window.confirm(t.pumpDeleteConfirm)) deletePumpLog(row.id); }}
          onUseInMix={() => { tap(); onUseInMix(prefillFromPump(row, scale)); }}
        />
      ))}

      <details className="surface rounded-2xl p-4 text-sm">
        <summary className="cursor-pointer font-semibold text-primary">{t.pumpDataTitle}</summary>
        <div className="mt-3 flex flex-col gap-3">
          <Toggle on={includeContext} onClick={() => setIncludeContext((v) => !v)}>
            {t.pumpIncludeContext}
          </Toggle>
          <p className="text-xs leading-snug text-muted">{t.pumpContextHint}</p>
          <div className="grid grid-cols-3 gap-2">
            <button type="button" disabled={pumpLogs.length === 0} className="h-12 rounded-lg border border-border px-1 text-sm leading-tight disabled:opacity-50" onClick={() => { tap(); exportPumps("csv"); }}>
              {t.logExportCsv}
            </button>
            <button type="button" disabled={pumpLogs.length === 0} className="h-12 rounded-lg border border-border px-1 text-sm leading-tight disabled:opacity-50" onClick={() => { tap(); exportPumps("json"); }}>
              {t.pumpExportJson}
            </button>
            <button type="button" className="h-12 rounded-lg border border-border px-1 text-sm leading-tight" onClick={() => importInput.current?.click()}>
              {t.pumpImportJson}
            </button>
          </div>
          <input
            ref={importInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importPumps(file);
            }}
          />
          {dataMsg && <p role="status" className="text-sm text-primary">{dataMsg}</p>}
        </div>
      </details>
    </div>
  );
}

function PumpRow({
  row,
  statusLabel,
  flagged,
  copy,
  onToggle,
  onDelete,
  onUseInMix,
}: {
  row: FuelPumpLog;
  statusLabel: string;
  flagged: boolean;
  copy: Copy;
  onToggle: () => void;
  onDelete: () => void;
  onUseInMix: () => void;
}) {
  return (
    <article className="surface flex flex-col gap-1 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">{row.stationName}</h3>
        <time className="text-xs text-muted">{new Date(row.loggedAt).toLocaleString()}</time>
      </div>
      <p className="text-sm">
        {displayFuel(row.fuelType, copy)}
        {row.pumpNumber ? ` · #${row.pumpNumber}` : ""}
        {row.suburb ? ` · ${row.suburb}` : ""}
      </p>
      <p className={flagged ? "text-sm text-warn" : "text-sm text-primary"}>{statusLabel}</p>
      {row.timingNote && <p className="text-sm">{row.timingNote}</p>}
      {row.notes && <p className="text-sm text-muted">{row.notes}</p>}
      <div className={`mt-2 grid gap-2 ${flagged ? "grid-cols-2" : "grid-cols-3"}`}>
        <button type="button" className="h-12 rounded-lg border border-border" onClick={onToggle}>
          {flagged ? copy.pumpMarkGood : copy.pumpFlag}
        </button>
        {!flagged && (
          <button type="button" className="h-12 rounded-lg bg-primary text-sm font-semibold text-primary-fg" onClick={onUseInMix}>
            {copy.pumpUseInMix}
          </button>
        )}
        <button type="button" className="flex h-12 items-center justify-center gap-2 rounded-lg border border-warn/40 text-warn" onClick={onDelete}>
          <Trash2 className="size-4" /> {copy.delete}
        </button>
      </div>
    </article>
  );
}

function Toggle({ on, onClick, children, title }: { on: boolean; onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`h-12 rounded-lg text-sm ${on ? "bg-primary text-primary-fg" : "border border-border"}`}
    >
      {children}
    </button>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <input className="field" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function NumField({
  label,
  value,
  onChange,
  max,
  title,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  max: number;
  title?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm" title={title}>
      <span className="text-muted">{label}</span>
      <input
        className="field font-mono"
        inputMode="decimal"
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(clampNum(e.target.value, 0, max))}
      />
    </label>
  );
}

/** Compact, collapsed-by-default steps for reading fuel level in the BMW cluster test menu. Read-only guidance. */
function BmwFuelTutorial() {
  const language = useFlexStore((s) => s.settings.language);
  const t = translations[resolveLang(language ?? "auto")];
  return (
    <details className="rounded-lg border border-border p-2 text-xs">
      <summary className="cursor-pointer font-semibold text-primary">{t.clusterTutTitle}</summary>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 leading-snug">
        <li>{fmt(t.clusterTutStep1, BMW_TEST_MENU)}</li>
        <li>{fmt(t.clusterTutStep2, BMW_TEST_MENU)}</li>
        <li>{fmt(t.clusterTutStep3, BMW_TEST_MENU)}</li>
      </ol>
      <p className="mt-2 leading-snug text-muted">{t.clusterTutRegion}</p>
      <p className="mt-1.5 border-l-2 border-primary pl-2 leading-snug">{t.clusterTutSafety}</p>
    </details>
  );
}

/** Dismissible one-line BMW tip. Dismissal is remembered in settings and shared by every place that shows it. */
function BmwClusterNote() {
  const settings = useFlexStore((s) => s.settings);
  const update = useFlexStore((s) => s.updateSettings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  if (isHintDismissed(settings.hintsDismissed, HINT_CLUSTER_BMW)) return null;
  const where = { cars: t.navCars, setup: t.navSetup };
  return (
    <div role="note" className="flex items-start justify-between gap-2 rounded-lg border border-border p-2 text-xs text-muted">
      <div className="flex flex-col gap-1">
        <p className="leading-snug">{fmt(t.clusterNoteBmw, where)}</p>
        <p className="leading-snug opacity-80">{fmt(t.clusterNoteRestore, where)}</p>
        <BmwFuelTutorial />
      </div>
      <button
        type="button"
        className="h-8 shrink-0 px-2 font-semibold text-primary"
        onClick={() => update({ hintsDismissed: dismissHint(settings.hintsDismissed, HINT_CLUSTER_BMW) })}
      >
        {t.dismiss}
      </button>
    </div>
  );
}

/** Collapsible, brand-tagged reference for reading the exact fuel level (hidden cluster menu / scan tool). */
function ClusterMenuCard({ highlight }: { highlight: ClusterBrandId | null }) {
  const settings = useFlexStore((s) => s.settings);
  const update = useFlexStore((s) => s.updateSettings);
  const t = translations[resolveLang(settings.language ?? "auto")];
  const tipDismissed = isHintDismissed(settings.hintsDismissed, HINT_CLUSTER_BMW);
  const [tipRestored, setTipRestored] = useState(false);
  const names: Record<ClusterBrandId, string> = { bmw: "BMW", vag: "VAG (VW / Audi)", subaru: "Subaru", jdm: "JDM", domestic: t.presetMakeDomestic };
  const paragraphs: Record<ClusterBrandId, string[]> = {
    bmw: [t.clusterBmwMenu, t.clusterBmwVin, t.clusterBmwTank],
    vag: [t.clusterVagTool],
    subaru: [t.clusterSubaruTool],
    jdm: [t.clusterJdmTool],
    domestic: [t.clusterDomesticTool],
  };
  return (
    <details className="surface rounded-2xl p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-primary">{t.clusterMenuTitle}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-xs leading-snug text-muted">{t.clusterMenuIntro}</p>
        {brandsFirst(highlight).map((brand) => (
          <section key={brand} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary">{names[brand]}</span>
              {brand === highlight && <span className="text-xs text-muted">{t.clusterYourCar}</span>}
            </div>
            {paragraphs[brand].map((text, i) => (
              <p key={i} className={`text-xs leading-snug ${brand === "bmw" && i === 1 ? "border-l-2 border-primary pl-2" : "text-muted"}`}>
                {text}
              </p>
            ))}
            {brand === "bmw" && <BmwFuelTutorial />}
            {brand === "bmw" && tipDismissed && (
              <button
                type="button"
                className="h-10 self-start rounded-lg border border-border px-3 text-xs font-semibold text-primary"
                onClick={() => {
                  update({ hintsDismissed: restoreHint(settings.hintsDismissed, HINT_CLUSTER_BMW) });
                  setTipRestored(true);
                }}
              >
                {t.clusterTipRestore}
              </button>
            )}
            {brand === "bmw" && tipRestored && !tipDismissed && (
              <p role="status" className="text-xs leading-snug text-primary">
                {fmt(t.clusterTipRestored, { cars: t.navCars, mix: t.navMix })}
              </p>
            )}
          </section>
        ))}
      </div>
    </details>
  );
}

/** Signed decimal field for the ECA bias (NumField is 0..max only). Keeps what you type, emits a clamped number. */
function BiasField({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const emitted = useRef(value);
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setText(String(value));
    }
  }, [value]);
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <input
        className="field font-mono"
        inputMode="decimal"
        placeholder={`±${ECA_BIAS_MAX}`}
        value={text}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          const n = clampEcaBias(parseTrim(raw) ?? 0);
          emitted.current = n;
          onChange(n);
        }}
      />
    </label>
  );
}

function EmptyCars() {
  const language = useFlexStore((s) => s.settings.language);
  const t = translations[resolveLang(language ?? "auto")];
  return <p className="py-8 text-center text-sm text-muted">{t.emptyCars}</p>;
}

/** "Tune: X · LTFT +2.5% · STFT -1.0% · ECA 30%" for whatever the fill actually recorded; "" when nothing was. */
function tunerLine(l: FillLog, tuneLabel: string): string {
  const trim = (n: number) => `${n > 0 ? "+" : ""}${n}%`;
  const parts: string[] = [];
  if (l.tuneName) parts.push(`${tuneLabel}: ${l.tuneName}`);
  if (l.ltft !== null && l.ltft !== undefined) parts.push(`LTFT ${trim(l.ltft)}`);
  if (l.stft !== null && l.stft !== undefined) parts.push(`STFT ${trim(l.stft)}`);
  if (l.eca !== null && l.eca !== undefined) parts.push(`ECA ${l.eca}%`);
  return parts.join(" · ");
}

/** Pump logs store the grade in a canonical English form; show the few words in it in the active language. */
function displayFuel(fuelType: string, t: Copy): string {
  return fuelType.replace(/^Race \/ Other/, t.pumpRaceOther).replace(/ \(Race\)$/, ` (${t.pumpRaceTag})`);
}

/** Builds the Mix prefill from a pump log: station / pump #, plus ethanol % and octane when the grade says so. */
function prefillFromPump(row: FuelPumpLog, scale: OctaneScale): MixPrefill {
  const out: MixPrefill = { station: row.stationName, pumpNo: row.pumpNumber };
  const blend = /^E(\d{1,3})$/i.exec(row.fuelType.trim());
  if (blend) {
    const e = Math.min(100, Number(blend[1]));
    if (e >= 50) out.ethE = e;
    else out.baseE = e;
    return out;
  }
  const oct = /^(RON|AKI)\s+(\d+(?:\.\d+)?)(?:\s*\(E(\d{1,3})\))?/.exec(row.fuelType.trim());
  if (oct) {
    const value = convertOctane(Number(oct[2]), oct[1] as OctaneScale, scale);
    const e = oct[3] ? Math.min(100, Number(oct[3])) : null;
    if (e !== null && e >= 50) {
      out.ethE = e;
      out.ethOct = value;
    } else {
      out.baseOct = value;
      if (e !== null) out.baseE = e;
    }
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const PUMP_STATUS_IDS: readonly string[] = ["good", "timing-pull", "watered-bad", "low-e"];

/** Validates a backup file. Returns null unless every record has the fields the app relies on. */
function parseBackup(data: unknown, allowPartial = false): { vehicles: Vehicle[]; logs: FillLog[]; pumpLogs: FuelPumpLog[] } | null {
  if (!isRecord(data)) return null;
  // Replace needs a full backup. Merge only adds, so any one list is enough (e.g. the Pumps tab's pump export).
  const hasLists = allowPartial ? ["vehicles", "logs", "pumpLogs"].some((k) => Array.isArray(data[k])) : Array.isArray(data.vehicles) && Array.isArray(data.logs);
  if (!hasLists) return null;
  const vehicleList: unknown[] = Array.isArray(data.vehicles) ? data.vehicles : [];
  const logList: unknown[] = Array.isArray(data.logs) ? data.logs : [];
  const pumpLogs: unknown[] = data.pumpLogs === undefined ? [] : Array.isArray(data.pumpLogs) ? data.pumpLogs : [null];
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const vehiclesOk = vehicleList.every(
    (v) => isRecord(v) && typeof v.id === "string" && typeof v.name === "string" && num(v.tankCapacityL) && num(v.reserveL) && num(v.calibrationOffsetL),
  );
  const logsOk = logList.every(
    (l) => isRecord(l) && typeof l.id === "string" && typeof l.vehicleId === "string" && typeof l.createdAt === "string" && num(l.baseVolumeL) && num(l.ethVolumeL) && num(l.resultE),
  );
  const pumpsOk = pumpLogs.every(
    (r) => isRecord(r) && typeof r.id === "string" && typeof r.stationName === "string" && typeof r.status === "string" && PUMP_STATUS_IDS.includes(r.status),
  );
  if (!vehiclesOk || !logsOk || !pumpsOk) return null;
  return { vehicles: vehicleList as Vehicle[], logs: logList as FillLog[], pumpLogs: pumpLogs as FuelPumpLog[] };
}

// ---- pump log export / import ----

/** What an export may say about the car and setup. Deliberately no VIN, nickname or other identifiers. */
type PumpExportContext = { region: string; octaneScale: OctaneScale; platform: string; tuneName: string };

function pumpExportContext(settings: { activeRegion: string; octaneScale: OctaneScale }, vehicle: Vehicle | undefined): PumpExportContext {
  const tune = vehicle?.tunes?.find((x) => x.id === vehicle.activeTuneId) ?? vehicle?.tunes?.[0];
  return {
    region: settings.activeRegion,
    octaneScale: settings.octaneScale,
    platform: vehicle ? [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ") : "",
    tuneName: tune?.name ?? "",
  };
}

/** CSV cell that spreadsheets won't run as a formula: a leading = + - @ (or tab / CR) gets a ' in front. */
function csvSafe(value: string): string {
  return csv(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
}

function pumpLogsToCsv(rows: FuelPumpLog[], ctx: PumpExportContext | null): string {
  const header = ["id", "logged_at", "station", "pump_number", "suburb", "fuel_type", "status", "timing_note", "notes", ...(ctx ? ["region", "octane_scale", "platform", "tune"] : [])];
  const lines = rows.map((r) =>
    [r.id, r.loggedAt, r.stationName, r.pumpNumber, r.suburb ?? "", r.fuelType, r.status, r.timingNote ?? "", r.notes ?? "", ...(ctx ? [ctx.region, ctx.octaneScale, ctx.platform, ctx.tuneName] : [])]
      .map((cell) => csvSafe(String(cell)))
      .join(","),
  );
  return "\uFEFF" + [header.join(","), ...lines].join("\n"); // BOM so Excel reads accents / Thai / Japanese as UTF-8
}

function downloadText(filename: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Reads a pump-log JSON file: a FlexMix pump export, a Setup backup (its pumpLogs are used), or a bare array.
 * Every row is rebuilt from known fields only (unknown keys are dropped, text is length-capped) and rows that
 * fail validation are counted, not imported. Returns null when the file has no pump log list at all.
 */
function parsePumpImport(data: unknown): { rows: FuelPumpLog[]; invalid: number } | null {
  const list = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.pumpLogs) ? data.pumpLogs : null;
  if (!list || list.length > 10000) return null;
  const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
  const rows: FuelPumpLog[] = [];
  let invalid = 0;
  for (const raw of list) {
    if (!isRecord(raw)) {
      invalid += 1;
      continue;
    }
    const stationName = text(raw.stationName, 200);
    const loggedAt = typeof raw.loggedAt === "string" ? Date.parse(raw.loggedAt) : NaN;
    if (!stationName || typeof raw.fuelType !== "string" || typeof raw.status !== "string" || !PUMP_STATUS_IDS.includes(raw.status) || !Number.isFinite(loggedAt)) {
      invalid += 1;
      continue;
    }
    const suburb = text(raw.suburb, 200);
    const timingNote = text(raw.timingNote, 500);
    const notes = text(raw.notes, 500);
    rows.push({
      id: text(raw.id, 100) || newId("pump"),
      stationName,
      pumpNumber: text(raw.pumpNumber, 50),
      fuelType: text(raw.fuelType, 200),
      status: raw.status as PumpStatus,
      ...(suburb ? { suburb } : {}),
      ...(timingNote ? { timingNote } : {}),
      ...(notes ? { notes } : {}),
      loggedAt: new Date(loggedAt).toISOString(),
    });
  }
  return { rows, invalid };
}

function clampNum(raw: string, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function roundDisp(n: number): number {
  return Math.round(n * 100) / 100;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function csv(s: string): string {
  if (/[",\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}
