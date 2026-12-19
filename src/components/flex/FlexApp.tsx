import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  blendGuardrail,
  calculateBlend,
  calculateSplash,
  convertOctane,
  convertPricePerLiter,
  displayToLiters,
  estimateOctane,
  ethanolFromSeparation,
  formatVolume,
  litersToDisplay,
  pricePerLiterFromDisplay,
  unitShort,
  usableCapacityL,
} from "@/lib/blendMath";
import {
  defaultTunes,
  newId,
  REGIONS,
  useFlexStore,
  type Accent,
  type FillLog,
  type LevelMode,
  type ThemeMode,
  type Tune,
  type Vehicle,
  type VolumeUnit,
} from "@/lib/flex-store";
import {
  Car,
  Droplets,
  History,
  Plus,
  Settings,
  Trash2,
  TriangleAlert,
} from "lucide-react";

type Tab = "mix" | "vehicles" | "history" | "settings";

const DELAYS = [
  { m: 15 as const, label: "15 min" },
  { m: 30 as const, label: "30 min" },
  { m: 60 as const, label: "1 hr" },
  { m: 120 as const, label: "2 hr" },
];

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

export function FlexApp() {
  const [hydrated, setHydrated] = useState(true);
  const [tab, setTab] = useState<Tab>("mix");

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
  const undoLogId = useFlexStore((s) => s.undoLogId);
  const undoLastLog = useFlexStore((s) => s.undoLastLog);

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
          <p className="font-mono text-xs tracking-[0.22em] text-primary uppercase">On device</p>
          <h1 className="font-display text-3xl leading-none">FlexMix</h1>
        </div>
        <p className="max-w-40 text-right text-xs leading-snug text-muted">
          Blend math, octane estimate, fuel log. No account.
        </p>
      </header>

      {banner && (
        <div className="mx-4 mb-3 flex items-start gap-3 rounded-xl border border-primary/40 bg-primary/10 px-3 py-3">
          <Droplets className="mt-0.5 size-5 shrink-0 text-primary" />
          <p className="flex-1 text-sm">{banner}</p>
          <button type="button" className="text-sm text-primary" onClick={clearBanner}>
            Dismiss
          </button>
        </div>
      )}

      <main className="flex-1 px-4 pb-28">
        {tab === "mix" && <MixTab />}
        {tab === "vehicles" && <VehiclesTab />}
        {tab === "history" && <HistoryTab />}
        {tab === "settings" && <SettingsTab />}
      </main>

      {undoLogId && (
        <div className="fixed inset-x-0 bottom-20 z-30 mx-auto flex w-full max-w-lg items-center justify-between gap-3 px-4">
          <div className="flex h-12 flex-1 items-center justify-between rounded-xl bg-primary px-4 text-primary-fg shadow">
            <span className="text-sm font-semibold">Fill logged</span>
            <button type="button" className="h-10 px-2 text-sm font-semibold underline" onClick={() => { tap(); undoLastLog(); }}>
              Undo
            </button>
          </div>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-lg border-t border-border bg-bg/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur">
        <ul className="grid grid-cols-4 gap-1">
          <TabButton id="mix" tab={tab} setTab={setTab} icon={<Droplets className="size-5" />} label="Mix" />
          <TabButton id="vehicles" tab={tab} setTab={setTab} icon={<Car className="size-5" />} label="Cars" />
          <TabButton id="history" tab={tab} setTab={setTab} icon={<History className="size-5" />} label="Log" />
          <TabButton id="settings" tab={tab} setTab={setTab} icon={<Settings className="size-5" />} label="Setup" />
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

function MixTab() {
  const vehicles = useFlexStore((s) => s.vehicles);
  const selectedId = useFlexStore((s) => s.selectedVehicleId);
  const setSelected = useFlexStore((s) => s.setSelected);
  const settings = useFlexStore((s) => s.settings);
  const addLog = useFlexStore((s) => s.addLog);
  const setLastEthanol = useFlexStore((s) => s.setLastEthanol);
  const armReminder = useFlexStore((s) => s.armReminder);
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
  const [partial, setPartial] = useState(false);
  const [partialDisplay, setPartialDisplay] = useState("20");
  const [splashKind, setSplashKind] = useState<"ethanol" | "base">("ethanol");
  const [splashDisplay, setSplashDisplay] = useState("10");
  const [tuneId, setTuneId] = useState(vehicle?.activeTuneId ?? "tune-e30");
  const [station, setStation] = useState("");
  const [pumpNo, setPumpNo] = useState("");
  const [ltft, setLtft] = useState("");
  const [stft, setStft] = useState("");
  const [eca, setEca] = useState("");
  const [showTester, setShowTester] = useState(false);
  const [sampleMl, setSampleMl] = useState("100");
  const [waterMl, setWaterMl] = useState("50");
  const [gasMl, setGasMl] = useState("15");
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

  const unit = settings.volumeUnit;
  const usable = vehicle ? usableCapacityL(vehicle.tankCapacityL, vehicle.calibrationOffsetL) : 0;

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
      fillLimitL: partial && mixMode === "fill" ? displayToLiters(Number(partialDisplay) || 0, unit) : null,
    });
  }, [vehicle, usable, levelMode, levelPercent, remainDisplay, unit, currentE, baseE, ethE, targetE, partial, partialDisplay, mixMode]);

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
    });
  }, [blend, mixMode, currentE, baseE, ethE, targetE, splashDisplay, splashKind, unit]);

  const plan = splash
    ? {
        ok: splash.ok,
        reason: splash.reason,
        baseToAddL: splash.baseToAddL,
        ethanolToAddL: splash.ethanolToAddL,
        totalFillL: splash.baseToAddL + splash.ethanolToAddL,
        resultingEthanolPct: splash.resultingEthanolPct,
        currentVolumeL: blend?.currentVolumeL ?? 0,
        spaceL: blend?.spaceL ?? 0,
      }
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
      fillLimitL: partial && mixMode === "fill" ? displayToLiters(Number(partialDisplay) || 0, unit) : null,
    });
  }, [vehicle, usable, levelMode, levelPercent, remainDisplay, unit, currentE, baseE, ethE, partial, partialDisplay, mixMode]);

  if (!vehicle || !blend || !plan) {
    return <EmptyCars />;
  }

  const guard = tune ? blendGuardrail(plan.resultingEthanolPct, tune.minE, tune.maxE, lowBlend?.resultingEthanolPct ?? plan.resultingEthanolPct) : null;
  const cost =
    settings.showPrices ? plan.baseToAddL * settings.basePricePerL + plan.ethanolToAddL * settings.ethPricePerL : 0;
  const summary = [
    `FlexMix · ${vehicle.name}`,
    tune ? `Tune: ${tune.name}` : "",
    `Pump ${formatVolume(plan.ethanolToAddL, unit)} ethanol (E${ethE}) + ${formatVolume(plan.baseToAddL, unit)} base (E${baseE})`,
    `Result E${plan.resultingEthanolPct.toFixed(1)} · est ${octane.toFixed(1)} ${settings.octaneScale} (approx)`,
    settings.showPrices && cost > 0 ? `Est. cost ${cost.toFixed(2)}` : "",
    station ? `Station ${station}${pumpNo ? ` pump ${pumpNo}` : ""}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  function logFill() {
    if (!vehicle || !plan.ok) return;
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
      ltft: ltft.trim() === "" ? null : Number(ltft),
      stft: stft.trim() === "" ? null : Number(stft),
      eca: eca.trim() === "" ? null : Number(eca),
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
    setSaved("Fill saved. Undo is at the bottom if that was early.");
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
      <label className="flex flex-col gap-1.5">
        <span className="text-xs tracking-wide text-muted uppercase">Vehicle</span>
        <select
          className="field"
          value={vehicle.id}
          onChange={(e) => setSelected(e.target.value)}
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
        <button type="button" onClick={() => { tap(); setMixMode("fill"); }} className={chip(mixMode === "fill")}>Fill tank</button>
        <button type="button" onClick={() => { tap(); setMixMode("splash"); }} className={chip(mixMode === "splash")}>Splash / trim</button>
      </div>

      {!!vehicle.tunes?.length && (
        <label className="flex flex-col gap-1.5">
          <span className="text-xs tracking-wide text-muted uppercase">Tune</span>
          <select
            className="field"
            value={tune?.id ?? ""}
            onChange={(e) => {
              const next = vehicle.tunes.find((t) => t.id === e.target.value);
              setTuneId(e.target.value);
              if (next) setTargetE(next.targetE);
            }}
          >
            {vehicle.tunes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · E{t.minE}–{t.maxE}
              </option>
            ))}
          </select>
          {tune?.notes && <p className="text-xs text-muted">{tune.notes}</p>}
        </label>
      )}

      <p className="text-sm text-muted">
        Usable tank {formatVolume(usable, unit)}
        {vehicle.reserveL > 0 ? ` · reserve ${formatVolume(vehicle.reserveL, unit)} at empty gauge` : ""}
        {vehicle.calibrationOffsetL !== 0
          ? ` · gauge offset ${vehicle.calibrationOffsetL > 0 ? "+" : ""}${formatVolume(Math.abs(vehicle.calibrationOffsetL), unit)}`
          : ""}
      </p>

      <section className="surface flex flex-col gap-3 p-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={`h-12 rounded-lg text-sm ${levelMode === "percent" ? "bg-primary text-primary-fg" : "bg-bg text-fg"}`}
            onClick={() => setLevelMode("percent")}
          >
            Gauge %
          </button>
          <button
            type="button"
            className={`h-12 rounded-lg text-sm ${levelMode === "volume" ? "bg-primary text-primary-fg" : "bg-bg text-fg"}`}
            onClick={() => setLevelMode("volume")}
          >
            Volume left ({unit})
          </button>
        </div>
        {levelMode === "percent" ? (
          <label className="flex flex-col gap-2">
            <span className="flex justify-between text-sm">
              <span>Current fuel level</span>
              <span className="font-mono text-primary">{levelPercent}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={levelPercent}
              onChange={(e) => setLevelPercent(Number(e.target.value))}
              className="accent-primary h-12 w-full"
            />
            <input
              className="field"
              inputMode="decimal"
              value={levelPercent}
              onChange={(e) => setLevelPercent(clampNum(e.target.value, 0, 100))}
            />
          </label>
        ) : (
          <Field
            label={`Volume remaining (${unit})`}
            value={remainDisplay}
            onChange={setRemainDisplay}
          />
        )}
        <p className="text-xs text-muted">
          About {formatVolume(blend.currentVolumeL, unit)} on board · room for {formatVolume(blend.spaceL, unit)}
        </p>
        {mixMode === "fill" && (
          <div className="flex flex-col gap-2">
            <button type="button" className={chip(partial)} onClick={() => { tap(); setPartial((p) => !p); }}>
              {partial ? "Custom fill volume on" : "Custom fill volume (partial)"}
            </button>
            {partial && (
              <Field label={`Add only this much (${unitShort(unit)})`} value={partialDisplay} onChange={setPartialDisplay} />
            )}
          </div>
        )}
        {mixMode === "splash" && (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={chip(splashKind === "ethanol")} onClick={() => setSplashKind("ethanol")}>Already pumped ethanol</button>
              <button type="button" className={chip(splashKind === "base")} onClick={() => setSplashKind("base")}>Already pumped base</button>
            </div>
            <Field label={`Already pumped (${unitShort(unit)})`} value={splashDisplay} onChange={setSplashDisplay} />
          </div>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3">
        <NumField label="Tank ethanol %" value={currentE} onChange={setCurrentE} max={100} />
        <NumField label="Target ethanol % (custom)" value={targetE} onChange={setTargetE} max={100} />
        <NumField label="Base pump E%" value={baseE} onChange={setBaseE} max={100} />
        <NumField label="Ethanol pump E%" value={ethE} onChange={setEthE} max={100} />
        <NumField label={`Base octane (${settings.octaneScale})`} value={baseOct} onChange={setBaseOct} max={130} />
        <NumField label={`Ethanol octane (${settings.octaneScale})`} value={ethOct} onChange={setEthOct} max={130} />
      </div>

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

      {settings.seasonalNote && (
        <p className="text-sm leading-snug text-muted">{settings.seasonalNote}</p>
      )}

      {!plan.ok && plan.reason && (
        <div className="flex gap-3 rounded-xl border border-warn/50 bg-warn/10 px-3 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" />
          <p>{plan.reason}</p>
        </div>
      )}
      {guard && (
        <div className="flex gap-3 rounded-xl border border-warn/50 bg-warn/10 px-3 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" />
          <p>{guard}</p>
        </div>
      )}

      <section className="grid grid-cols-2 gap-3">
        <ResultCard kicker="Pump ethanol" value={formatVolume(plan.ethanolToAddL, unit)} />
        <ResultCard kicker="Pump base" value={formatVolume(plan.baseToAddL, unit)} />
        <ResultCard kicker="Total fill" value={formatVolume(plan.totalFillL, unit)} />
        <ResultCard kicker="Resulting E%" value={`E${plan.resultingEthanolPct.toFixed(1)}`} />
        <div className="surface col-span-2 p-4">
          <p className="text-xs tracking-wide text-muted uppercase">Estimated octane</p>
          <p className="font-mono text-4xl text-primary">{octane.toFixed(1)}</p>
          <p className="text-xs text-muted">
            Estimate only · {settings.octaneScale}. RON ≈ AKI × 1.045 is an approximation, not a lab rating.
          </p>
        </div>
        {settings.showPrices && (
          <div className="surface col-span-2 p-4">
            <p className="text-xs tracking-wide text-muted uppercase">Estimated cost</p>
            <p className="font-mono text-3xl">{cost.toFixed(2)}</p>
          </div>
        )}
      </section>

      <button type="button" className="h-12 rounded-xl border border-border text-sm" onClick={() => setShowTester((v) => !v)}>
        {showTester ? "Hide ethanol tester" : "Test kit / ethanol tester"}
      </button>
      {showTester && (
        <section className="surface flex flex-col gap-3 p-3">
          <p className="text-sm text-muted">
            Shake a measured fuel sample with water. Enter the gasoline still floating on top. Ethanol % ≈ (sample − gasoline layer) / sample.
          </p>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Sample" value={sampleMl} onChange={setSampleMl} />
            <Field label="Water" value={waterMl} onChange={setWaterMl} />
            <Field label="Gas layer" value={gasMl} onChange={setGasMl} />
          </div>
          <p className="text-sm">{tester.note}</p>
          {tester.ok && (
            <button type="button" className="h-12 rounded-lg bg-primary text-primary-fg" onClick={() => { tap(); setEthE(tester.ethanolPct); }}>
              Use E{tester.ethanolPct.toFixed(1)} as ethanol pump
            </button>
          )}
        </section>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Field label="Station" value={station} onChange={setStation} />
        <Field label="Pump #" value={pumpNo} onChange={setPumpNo} />
        <Field label="LTFT %" value={ltft} onChange={setLtft} />
        <Field label="STFT %" value={stft} onChange={setStft} />
        <Field label="ECA / sensor E%" value={eca} onChange={setEca} />
      </div>
      <Field label="Notes (optional)" value={notes} onChange={setNotes} />

      <button
        type="button"
        className="h-12 rounded-xl border border-border"
        onClick={() => { tap(); void shareSummary(summary); }}
      >
        Share fill
      </button>
      <button
        type="button"
        className={`h-12 rounded-xl border border-border ${settings.keepAwake ? "bg-primary text-primary-fg" : ""}`}
        onClick={() => { tap(); useFlexStore.getState().updateSettings({ keepAwake: !settings.keepAwake }); }}
      >
        {settings.keepAwake ? "Screen staying awake" : "Keep screen awake"}
      </button>
      <button
        type="button"
        disabled={!plan.ok}
        onClick={logFill}
        className="h-14 rounded-xl bg-primary text-base font-semibold text-primary-fg disabled:opacity-40"
      >
        Log this fill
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
  const vehicles = useFlexStore((s) => s.vehicles);
  const upsert = useFlexStore((s) => s.upsertVehicle);
  const remove = useFlexStore((s) => s.deleteVehicle);
  const unit = useFlexStore((s) => s.settings.volumeUnit);
  const [editing, setEditing] = useState<Vehicle | null>(null);

  function startNew() {
    setEditing({
      id: newId("veh"),
      name: "",
      make: "",
      model: "",
      year: "",
      tankCapacityL: displayToLiters(60, unit) > 0 && unit === "gal" ? 60 : 60,
      calibrationOffsetL: 0,
      reserveL: 0,
      defaultBaseE: 10,
      defaultBaseOctane: unit ? 91 : 91,
      defaultEthE: 85,
      defaultEthOctane: 105,
      defaultTargetE: 30,
      lastEthanolPct: 10,
      tunes: defaultTunes(),
      activeTuneId: "tune-e30",
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <button type="button" onClick={startNew} className="flex h-14 items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-fg">
        <Plus className="size-5" /> Add vehicle
      </button>
      {vehicles.length === 0 && <EmptyCars />}
      {vehicles.map((v) => (
        <article key={v.id} className="surface flex flex-col gap-2 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{v.name || "Untitled"}</h2>
              <p className="text-sm text-muted">
                {[v.year, v.make, v.model].filter(Boolean).join(" ") || "No make listed"}
              </p>
            </div>
            <p className="font-mono text-sm text-primary">E{v.defaultTargetE}</p>
          </div>
          <p className="text-sm text-muted">
            Tank {formatVolume(usableCapacityL(v.tankCapacityL, v.calibrationOffsetL), unit)} usable · last tank E
            {v.lastEthanolPct}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="h-12 rounded-lg border border-border" onClick={() => setEditing(v)}>
              Edit
            </button>
            <button
              type="button"
              className="flex h-12 items-center justify-center gap-2 rounded-lg border border-warn/40 text-warn"
              onClick={() => {
                if (window.confirm(`Delete ${v.name || "this vehicle"} and its fill logs?`)) remove(v.id);
              }}
            >
              <Trash2 className="size-4" /> Delete
            </button>
          </div>
        </article>
      ))}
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
  const [v, setV] = useState(initial);
  const set = (patch: Partial<Vehicle>) => setV((cur) => ({ ...cur, ...patch }));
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
      <h2 className="text-lg font-semibold">{initial.name ? "Edit vehicle" : "New vehicle"}</h2>
      <Field label="Name / nickname" value={v.name} onChange={(name) => set({ name })} />
      <div className="grid grid-cols-3 gap-2">
        <Field label="Make" value={v.make} onChange={(make) => set({ make })} />
        <Field label="Model" value={v.model} onChange={(model) => set({ model })} />
        <Field label="Year" value={v.year} onChange={(year) => set({ year })} />
      </div>
      <Field
        label={`Stated tank (${unit})`}
        value={String(tankDisp)}
        onChange={(raw) => set({ tankCapacityL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-muted">Calibration offset ({unit})</span>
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
        <span className="text-xs text-muted">Positive adds fillable volume the gauge under-reads.</span>
      </label>
      <Field
        label={`Reserve at empty gauge (${unit})`}
        value={String(resDisp)}
        onChange={(raw) => set({ reserveL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumField label="Default base E%" value={v.defaultBaseE} onChange={(n) => set({ defaultBaseE: n })} max={100} />
        <NumField label="Base octane" value={v.defaultBaseOctane} onChange={(n) => set({ defaultBaseOctane: n })} max={130} />
        <NumField label="Default ethanol E%" value={v.defaultEthE} onChange={(n) => set({ defaultEthE: n })} max={100} />
        <NumField label="Ethanol octane" value={v.defaultEthOctane} onChange={(n) => set({ defaultEthOctane: n })} max={130} />
        <NumField label="Default target E%" value={v.defaultTargetE} onChange={(n) => set({ defaultTargetE: n })} max={100} />
        <NumField label="Known tank E%" value={v.lastEthanolPct} onChange={(n) => set({ lastEthanolPct: n })} max={100} />
      </div>
      <TuneEditor
        tunes={v.tunes?.length ? v.tunes : defaultTunes()}
        activeTuneId={v.activeTuneId || "tune-e30"}
        onChange={(tunes, activeTuneId) => set({ tunes, activeTuneId })}
      />
      <button type="submit" className="h-14 rounded-xl bg-primary font-semibold text-primary-fg">
        Save vehicle
      </button>
      <button type="button" onClick={onCancel} className="h-12 text-sm text-muted">
        Cancel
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
        <h3 className="font-semibold">Tunes / maps</h3>
        <button type="button" className="text-sm text-primary" onClick={addTune}>
          + Add tune
        </button>
      </div>
      <ul className="flex flex-col gap-2">
        {tunes.map((t) => (
          <li key={t.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="active-tune"
                checked={activeTuneId === t.id}
                onChange={() => onChange(tunes, t.id)}
                className="size-4"
                aria-label={`Active tune ${t.name}`}
              />
              <button
                type="button"
                className="flex-1 text-left text-sm font-medium"
                onClick={() => setDraftId(draftId === t.id ? null : t.id)}
              >
                {t.name || "Untitled"} · E{t.targetE}
                <span className="text-muted"> ({t.minE}–{t.maxE})</span>
              </button>
              <button
                type="button"
                className="text-xs text-warn disabled:opacity-40"
                disabled={tunes.length <= 1}
                onClick={() => removeTune(t.id)}
              >
                Delete
              </button>
            </div>
            {draftId === t.id && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Name" value={t.name} onChange={(name) => updateTune(t.id, { name })} />
                <NumField label="Target E%" value={t.targetE} onChange={(n) => updateTune(t.id, { targetE: n })} max={100} />
                <NumField label="Min E%" value={t.minE} onChange={(n) => updateTune(t.id, { minE: n })} max={100} />
                <NumField label="Max E%" value={t.maxE} onChange={(n) => updateTune(t.id, { maxE: n })} max={100} />
                <div className="col-span-2">
                  <Field label="Notes" value={t.notes} onChange={(notes) => updateTune(t.id, { notes })} />
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Radio selects the active tune. Expand a row to edit.</p>
    </div>
  );
}

function HistoryTab() {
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
        <span className="text-xs tracking-wide text-muted uppercase">Filter</span>
        <select className="field" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All vehicles</option>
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
          <p className="text-xs text-muted">Fills</p>
        </div>
        <div>
          <p className="font-mono text-2xl">{shown.length ? `E${avg.toFixed(0)}` : "—"}</p>
          <p className="text-xs text-muted">Avg blend</p>
        </div>
        <div>
          <p className="font-mono text-sm leading-8">{last ? shortDate(last.createdAt) : "—"}</p>
          <p className="text-xs text-muted">Last fill</p>
        </div>
      </section>
      <button type="button" disabled={shown.length === 0} onClick={exportCsv} className="h-12 rounded-xl border border-border disabled:opacity-40">
        Export CSV
      </button>
      {shown.length === 0 && (
        <p className="py-8 text-center text-sm text-muted">No fill-ups yet. Log one from Mix.</p>
      )}
      {shown.map((l) => {
        const name = vehicles.find((v) => v.id === l.vehicleId)?.name ?? "Removed vehicle";
        return (
          <article key={l.id} className="surface flex flex-col gap-1 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">{name}</h2>
              <time className="text-xs text-muted">{new Date(l.createdAt).toLocaleString()}</time>
            </div>
            <p className="font-mono text-sm">
              Base {formatVolume(l.baseVolumeL, unit)} · Eth {formatVolume(l.ethVolumeL, unit)}
            </p>
            <p className="text-sm">
              Pumps E{l.baseE} / E{l.ethE} → <span className="text-primary">E{l.resultE.toFixed(1)}</span>
              {" · "}est {l.resultOctane.toFixed(1)} {l.octaneScale}
            </p>
            {l.notes && <p className="text-sm text-muted">{l.notes}</p>}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" className="h-12 rounded-lg border border-border" onClick={() => setEditing(l)}>
                Edit
              </button>
              <button
                type="button"
                className="h-12 rounded-lg border border-warn/40 text-warn"
                onClick={() => {
                  if (window.confirm("Delete this fill?")) deleteLog(l.id);
                }}
              >
                Delete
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
  const [draft, setDraft] = useState(log);
  return (
    <form
      className="surface flex flex-col gap-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <h2 className="font-semibold">Edit fill</h2>
      <Field
        label={`Base added (${unit})`}
        value={String(roundDisp(litersToDisplay(draft.baseVolumeL, unit)))}
        onChange={(raw) => setDraft({ ...draft, baseVolumeL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <Field
        label={`Ethanol added (${unit})`}
        value={String(roundDisp(litersToDisplay(draft.ethVolumeL, unit)))}
        onChange={(raw) => setDraft({ ...draft, ethVolumeL: displayToLiters(Number(raw) || 0, unit) })}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumField label="Result E%" value={draft.resultE} onChange={(n) => setDraft({ ...draft, resultE: n })} max={100} />
        <NumField label="Est. octane" value={draft.resultOctane} onChange={(n) => setDraft({ ...draft, resultOctane: n })} max={130} />
      </div>
      <Field label="Notes" value={draft.notes} onChange={(notes) => setDraft({ ...draft, notes })} />
      <button type="submit" className="h-14 rounded-xl bg-primary font-semibold text-primary-fg">
        Save changes
      </button>
      <button type="button" className="h-12 text-sm text-muted" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

function SettingsTab() {
  const settings = useFlexStore((s) => s.settings);
  const update = useFlexStore((s) => s.updateSettings);
  return (
    <div className="flex flex-col gap-4">
      <section className="surface flex flex-col gap-3 p-4">
        <h2 className="font-semibold">Units</h2>
        <div className="grid grid-cols-2 gap-2">
          <Toggle on={settings.volumeUnit === "L"} onClick={() => update({ volumeUnit: "L" })}>
            Litres
          </Toggle>
          <Toggle on={settings.volumeUnit === "gal"} onClick={() => update({ volumeUnit: "gal" })}>
            US gallons
          </Toggle>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Toggle on={settings.octaneScale === "AKI"} onClick={() => update({ octaneScale: "AKI" })}>
            AKI (91/93)
          </Toggle>
          <Toggle on={settings.octaneScale === "RON"} onClick={() => update({ octaneScale: "RON" })}>
            RON (95/98)
          </Toggle>
        </div>
        <p className="text-xs leading-snug text-muted">
          Switching AKI and RON does not rewrite your numbers. A rough rule of thumb is AKI ≈ RON − 4,
          but pump MON is unknown, so FlexMix will not invent a conversion.
        </p>
      </section>

      <section className="surface flex flex-col gap-3 p-4">
        <h2 className="font-semibold">Post-fill reminder</h2>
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
          {settings.reminderEnabled ? "Reminder on" : "Reminder off"}
        </button>
        <div className="grid grid-cols-4 gap-2">
          {DELAYS.map((d) => (
            <button
              key={d.m}
              type="button"
              onClick={() => update({ reminderMinutes: d.m })}
              className={`h-12 rounded-lg text-sm ${
                settings.reminderMinutes === d.m ? "bg-primary text-primary-fg" : "border border-border"
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>
        <Field
          label="Message"
          value={settings.reminderMessage}
          onChange={(reminderMessage) => update({ reminderMessage })}
        />
        <p className="text-xs leading-snug text-muted">
          The reminder fires while FlexMix is open. If you leave and come back after it is due, it shows
          at the top of the app. This browser cannot wake the phone the way a native local notification can.
        </p>
      </section>

      <section className="surface flex flex-col gap-3 p-4">
        <h2 className="font-semibold">Seasonal ethanol note</h2>
        <Field
          label="Shown on the mix screen"
          value={settings.seasonalNote}
          onChange={(seasonalNote) => update({ seasonalNote })}
        />
      </section>
    </div>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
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
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  max: number;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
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

function EmptyCars() {
  return <p className="py-8 text-center text-sm text-muted">Add a vehicle under Cars to start blending.</p>;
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
