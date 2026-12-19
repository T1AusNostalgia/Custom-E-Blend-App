import { r as __toESM } from "../_runtime.mjs";
import { Wt as require_react, y as require_jsx_runtime } from "../_libs/@tanstack/react-router+[...].mjs";
import { n as create, t as persist } from "../_libs/zustand.mjs";
import { a as History, i as Plus, n as Trash2, o as Droplets, r as Settings, s as Car, t as TriangleAlert } from "../_libs/lucide-react.mjs";
// node_modules/.nitro/vite/services/ssr/assets/routes-B-NOfS6R.js
var import_react = /* @__PURE__ */ __toESM(require_react());
var import_jsx_runtime = require_jsx_runtime();
/**
* Pure ethanol-blend math. Volumes are litres. Ethanol figures are percents
* (0–100), never fractions, at the public boundary. No I/O.
*
* Tank model
* ----------
* usableCapacityL is the volume from a truly empty tank to the filler neck
* AFTER the calibration offset has been applied by the caller
* (stated capacity + offset, clamped ≥ 0).
*
* reserveL is fuel that is still in the tank when the gauge reads 0%.
* Percent mode: current = reserve + (pct/100) * (usable − reserve).
* Volume mode: the caller already knows the litres on board; reserve is not
* added a second time.
*/
var LITERS_PER_US_GALLON = 3.785411784;
/** UK / Imperial gallon. */
var LITERS_PER_UK_GALLON = 4.54609;
/** Rough rule the app labels as an approximation: RON ≈ AKI × this factor. */
var RON_PER_AKI = 1.045;
function normalizeUnit(unit) {
	if (unit === "gal" || unit === "usgal") return "usgal";
	if (unit === "ukgal") return "ukgal";
	return "L";
}
function unitShort(unit) {
	const u = normalizeUnit(unit);
	if (u === "usgal") return "US gal";
	if (u === "ukgal") return "UK gal";
	return "L";
}
function litersPer(unit) {
	const u = normalizeUnit(unit);
	if (u === "usgal") return LITERS_PER_US_GALLON;
	if (u === "ukgal") return LITERS_PER_UK_GALLON;
	return 1;
}
/** Resulting ethanol within this many percentage points counts as "on target". */
var TARGET_TOLERANCE_PCT = .2;
function clamp(n, min, max) {
	if (!Number.isFinite(n)) return min;
	return Math.min(max, Math.max(min, n));
}
function nonNeg(n) {
	if (!Number.isFinite(n) || n < 0) return 0;
	return n;
}
function round3(n) {
	return Math.round(n * 1e3) / 1e3;
}
/** Percent 0–100 → fraction 0–1. */
function frac(pct) {
	return clamp(pct, 0, 100) / 100;
}
function litersToDisplay(liters, unit) {
	return nonNeg(liters) / litersPer(unit);
}
function displayToLiters(value, unit) {
	return nonNeg(value) * litersPer(unit);
}
function formatVolume(liters, unit, digits = 2) {
	return `${litersToDisplay(liters, unit).toFixed(digits)} ${unitShort(unit)}`;
}
/** Convert a stored octane number. Identity when the scale does not change. */
function convertOctane(value, from, to) {
	if (!Number.isFinite(value) || from === to) return round3(Number.isFinite(value) ? value : 0);
	return round3(from === "AKI" ? value * RON_PER_AKI : value / RON_PER_AKI);
}
/**
* Solve the two-fuel fill that reaches `targetEthanolPct` when the tank is
* brought up to usable capacity.
*
* Let C be usable capacity, V current volume, S = C − V.
* Vb + Ve = S
* (V·Ce + Vb·Eb + Ve·Ee) / C = T
* ⇒ Ve = (T·C − V·Ce − S·Eb) / (Ee − Eb)
*
* Ve is clamped to [0, S]. If the clamp moves the result off the target, the
* blend is reported impossible (tank too full, already past the target and the
* pumps cannot pull it back, identical pump ethanol, etc.).
*/
function calculateBlend(input) {
	const usable = nonNeg(input.usableCapacityL);
	const reserve = clamp(nonNeg(input.reserveL), 0, usable);
	const aboveReserve = Math.max(0, usable - reserve);
	let current;
	if (input.levelMode === "volume") current = clamp(nonNeg(input.currentVolumeL), 0, usable);
	else current = reserve + clamp(input.levelPercent, 0, 100) / 100 * aboveReserve;
	current = clamp(current, 0, usable);
	const spaceToNeck = Math.max(0, usable - current);
	let space = spaceToNeck;
	let limitNote = null;
	if (input.fillLimitL != null && Number.isFinite(input.fillLimitL)) {
		const wanted = nonNeg(input.fillLimitL);
		if (wanted > spaceToNeck + 1e-6) {
			limitNote = "That partial fill is larger than the space left in the tank.";
			space = spaceToNeck;
		} else space = wanted;
	}
	const ce = frac(input.currentEthanolPct);
	const eb = frac(input.baseEthanolPct);
	const ee = frac(input.ethanolFuelPct);
	const target = frac(input.targetEthanolPct);
	const empty = {
		ok: false,
		reason: "Tank capacity is zero. Set a usable tank size on the vehicle.",
		usableCapacityL: round3(usable),
		currentVolumeL: round3(current),
		spaceL: 0,
		baseToAddL: 0,
		ethanolToAddL: 0,
		totalFillL: 0,
		resultingEthanolPct: round3(ce * 100)
	};
	if (usable <= 0) return empty;
	const ethanolOf = (baseAdd, ethAdd) => {
		const total = current + baseAdd + ethAdd;
		if (total <= 0) return 0;
		return clamp((current * ce + baseAdd * eb + ethAdd * ee) / total * 100, 0, 100);
	};
	if (space <= 1e-6) {
		const resulting = ethanolOf(0, 0);
		const ok = Math.abs(resulting - target * 100) <= TARGET_TOLERANCE_PCT;
		return {
			ok,
			reason: ok ? null : "Tank is already full, so the blend cannot change. Use some fuel or lower the current level.",
			usableCapacityL: round3(usable),
			currentVolumeL: round3(current),
			spaceL: 0,
			baseToAddL: 0,
			ethanolToAddL: 0,
			totalFillL: 0,
			resultingEthanolPct: round3(resulting)
		};
	}
	let ethAdd;
	if (Math.abs(ee - eb) < 1e-9) ethAdd = 0;
	else ethAdd = (target * (current + space) - current * ce - space * eb) / (ee - eb);
	if (!Number.isFinite(ethAdd)) ethAdd = 0;
	ethAdd = clamp(ethAdd, 0, space);
	const baseAdd = Math.max(0, space - ethAdd);
	const resulting = ethanolOf(baseAdd, ethAdd);
	const ok = Math.abs(resulting - target * 100) <= TARGET_TOLERANCE_PCT;
	let reason = null;
	if (!ok) {
		if (current <= 1e-6 && Math.abs(ee - eb) < 1e-9) reason = "Base fuel and ethanol fuel have the same ethanol content, so the target cannot be reached.";
		else if (space < usable && current > 0) {
			const allBase = ethanolOf(space, 0);
			const allEth = ethanolOf(0, space);
			const lo = Math.min(allBase, allEth, ce * 100);
			const hi = Math.max(allBase, allEth, ce * 100);
			if (target * 100 < lo - TARGET_TOLERANCE_PCT || target * 100 > hi + TARGET_TOLERANCE_PCT) reason = "Target is outside the range you can reach with the fuel already in the tank. The tank is too full, or both pumps sit on the wrong side of the target.";
			else reason = "This fill cannot hit the target exactly with the current tank level and pump ethanol.";
		} else reason = "This fill cannot hit the target exactly with these pump ethanol contents.";
	}
	const achieved = ok && !limitNote;
	return {
		ok: achieved,
		reason: achieved ? null : reason ?? limitNote,
		usableCapacityL: round3(usable),
		currentVolumeL: round3(current),
		spaceL: round3(spaceToNeck),
		baseToAddL: round3(baseAdd),
		ethanolToAddL: round3(ethAdd),
		totalFillL: round3(baseAdd + ethAdd),
		resultingEthanolPct: round3(resulting)
	};
}
/**
* One pump is already in the tank from this stop. Solve the other pump so the
* combined tank hits the target. Does not try to fill to the neck.
*/
function calculateSplash(input) {
	const current = nonNeg(input.currentVolumeL);
	const pumped = nonNeg(input.alreadyPumpedL);
	const ce = frac(input.currentEthanolPct);
	const eb = frac(input.baseEthanolPct);
	const ee = frac(input.ethanolFuelPct);
	const t = frac(input.targetEthanolPct);
	const knownEth = input.alreadyKind === "ethanol" ? pumped : 0;
	const knownBase = input.alreadyKind === "base" ? pumped : 0;
	const v = current + pumped;
	const finish = (baseAdd, ethAdd, ok, reason) => {
		const total = current + knownBase + baseAdd + knownEth + ethAdd;
		const ethanol = current * ce + (knownBase + baseAdd) * eb + (knownEth + ethAdd) * ee;
		const pct = total <= 0 ? 0 : clamp(ethanol / total * 100, 0, 100);
		return {
			ok,
			reason,
			baseToAddL: round3(knownBase + baseAdd),
			ethanolToAddL: round3(knownEth + ethAdd),
			resultingEthanolPct: round3(pct)
		};
	};
	if (pumped <= 0 && current <= 0) return finish(0, 0, false, "Enter what is already in the tank or what you already pumped.");
	if (input.alreadyKind === "ethanol") {
		const denom = eb - t;
		if (Math.abs(denom) < 1e-9) {
			const pct = v <= 0 ? 0 : (current * ce + pumped * ee) / v * 100;
			const ok = Math.abs(pct - t * 100) <= TARGET_TOLERANCE_PCT;
			return finish(0, 0, ok, ok ? null : "Base fuel matches the target ethanol, so more of it cannot correct the blend.");
		}
		const vb = (t * v - current * ce - pumped * ee) / denom;
		if (!Number.isFinite(vb) || vb < -1e-6) return finish(0, 0, false, "More base fuel cannot bring this mix to the target. The ethanol already pumped is on the wrong side of the target.");
		return finish(Math.max(0, vb), 0, true, null);
	}
	const denom = ee - t;
	if (Math.abs(denom) < 1e-9) {
		const pct = v <= 0 ? 0 : (current * ce + pumped * eb) / v * 100;
		const ok = Math.abs(pct - t * 100) <= TARGET_TOLERANCE_PCT;
		return finish(0, 0, ok, ok ? null : "Ethanol fuel matches the target, so more of it cannot correct the blend.");
	}
	const ve = (t * v - current * ce - pumped * eb) / denom;
	if (!Number.isFinite(ve) || ve < -1e-6) return finish(0, 0, false, "More ethanol cannot bring this mix to the target.");
	return finish(0, Math.max(0, ve), true, null);
}
/**
* Water-separation tube. `gasolineLayer` is the fuel left floating on top
* after the shake. Ethanol is what left the fuel layer. Water is only used
* to warn when the sample was too dry to pull all the ethanol out.
*/
function ethanolFromSeparation(sample, water, gasolineLayer) {
	const s = nonNeg(sample);
	const w = nonNeg(water);
	const g = nonNeg(gasolineLayer);
	if (s <= 0) return {
		ok: false,
		ethanolPct: 0,
		note: "Enter the fuel sample volume."
	};
	if (g > s + 1e-6) return {
		ok: false,
		ethanolPct: 0,
		note: "The gasoline layer cannot be larger than the sample."
	};
	const pct = clamp((s - g) / s * 100, 0, 100);
	const absorbed = s - g;
	let note = `About E${pct.toFixed(1)}. Ethanol volume ≈ sample minus the top gasoline layer.`;
	if (w + 1e-6 < absorbed) note += " Water looks short of the ethanol that left the fuel — add more water and retest or the reading is low.";
	return {
		ok: true,
		ethanolPct: round3(pct),
		note
	};
}
/** Safe-window check for a calculated resulting ethanol percent. */
function blendGuardrail(resultE, minE, maxE, bestDilutionE) {
	const lo = Math.min(minE, maxE);
	const hi = Math.max(minE, maxE);
	if (bestDilutionE > hi + TARGET_TOLERANCE_PCT) return `Residual ethanol will not dilute into the safe window (E${lo}–E${hi}) in one fill. Plan another fill after you burn some of this tank.`;
	if (resultE < lo - TARGET_TOLERANCE_PCT || resultE > hi + TARGET_TOLERANCE_PCT) return `Resulting E${resultE.toFixed(1)} is outside this tune's safe window (E${lo}–E${hi}).`;
	return null;
}
/**
* Linear octane estimate.
*
* Fuel already in the tank has no measured octane, so it is placed on the
* straight line between base-fuel octane and ethanol-fuel octane using its
* ethanol percent. Added fuel uses the pump octane the driver entered.
* The result is the volume-weighted average. It is an estimate, not a lab AKI/RON.
*/
function estimateOctane(input) {
	const current = nonNeg(input.currentVolumeL);
	const baseAdd = nonNeg(input.baseToAddL);
	const ethAdd = nonNeg(input.ethanolToAddL);
	const total = current + baseAdd + ethAdd;
	const baseOct = Number.isFinite(input.baseOctane) ? input.baseOctane : 0;
	const ethOct = Number.isFinite(input.ethanolOctane) ? input.ethanolOctane : baseOct;
	if (total <= 0) return round3(baseOct);
	const span = input.ethanolFuelPct - input.baseEthanolPct;
	let currentOct = baseOct;
	if (Math.abs(span) > 1e-9) currentOct = baseOct + clamp((input.currentEthanolPct - input.baseEthanolPct) / span, -.25, 1.25) * (ethOct - baseOct);
	const blended = (current * currentOct + baseAdd * baseOct + ethAdd * ethOct) / total;
	if (!Number.isFinite(blended)) return round3(baseOct);
	return round3(blended);
}
/** Usable fill volume after calibration. Never negative. */
function usableCapacityL(statedCapacityL, calibrationOffsetL) {
	const stated = nonNeg(statedCapacityL);
	return Math.max(0, stated + (Number.isFinite(calibrationOffsetL) ? calibrationOffsetL : 0));
}
var SEED_VEHICLE_ID = "veh-daily";
function defaultTunes() {
	return [
		{
			id: "tune-stock",
			name: "Stock pump",
			targetE: 10,
			minE: 0,
			maxE: 15,
			notes: "Pump fuel only. No extra timing."
		},
		{
			id: "tune-e30",
			name: "E30 map",
			targetE: 30,
			minE: 25,
			maxE: 35,
			notes: "Typical modest timing and boost bump."
		},
		{
			id: "tune-e50",
			name: "E50 map",
			targetE: 50,
			minE: 45,
			maxE: 55,
			notes: "Confirm injectors and fuel pump headroom."
		},
		{
			id: "tune-flex",
			name: "Flex / ECA",
			targetE: 40,
			minE: 10,
			maxE: 85,
			notes: "Content sensor trims the map. Log the sensor reading."
		}
	];
}
var seedVehicle = {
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
	activeTuneId: "tune-e30"
};
var defaultSettings = {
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
	showPrices: false
};
var REGIONS = [
	{
		id: "au",
		label: "Australia",
		unit: "L",
		scale: "RON",
		baseE: 10,
		ethE: 85,
		baseOct: 91,
		pumps: "RON 91 / 95 / 98 · E10 / E85"
	},
	{
		id: "us",
		label: "United States",
		unit: "usgal",
		scale: "AKI",
		baseE: 10,
		ethE: 85,
		baseOct: 87,
		pumps: "AKI 87 / 91 / 93 · E10 / E85"
	},
	{
		id: "eu",
		label: "Europe",
		unit: "L",
		scale: "RON",
		baseE: 10,
		ethE: 85,
		baseOct: 95,
		pumps: "RON 95 / 98 · E10 / E85"
	},
	{
		id: "uk",
		label: "United Kingdom",
		unit: "ukgal",
		scale: "RON",
		baseE: 10,
		ethE: 85,
		baseOct: 95,
		pumps: "RON 95 / 97 / 99 · litres shown as UK gal"
	}
];
function uid(prefix) {
	return `${prefix}-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
}
function newId(prefix) {
	return uid(prefix);
}
var useFlexStore = create()(persist((set) => ({
	vehicles: [seedVehicle],
	logs: [],
	settings: defaultSettings,
	selectedVehicleId: SEED_VEHICLE_ID,
	pendingReminder: null,
	reminderBanner: null,
	undoLogId: null,
	setSelected: (id) => set({ selectedVehicleId: id }),
	upsertVehicle: (v) => set((s) => {
		return {
			vehicles: s.vehicles.some((x) => x.id === v.id) ? s.vehicles.map((x) => x.id === v.id ? v : x) : [...s.vehicles, v],
			selectedVehicleId: v.id
		};
	}),
	deleteVehicle: (id) => set((s) => {
		const vehicles = s.vehicles.filter((v) => v.id !== id);
		const next = vehicles[0];
		return {
			vehicles,
			logs: s.logs.filter((l) => l.vehicleId !== id),
			selectedVehicleId: s.selectedVehicleId === id ? next?.id ?? "" : s.selectedVehicleId
		};
	}),
	updateSettings: (patch) => set((s) => ({ settings: {
		...defaultSettings,
		...s.settings,
		...patch
	} })),
	setScale: (scale) => set((s) => {
		if (s.settings.octaneScale === scale) return s;
		const from = s.settings.octaneScale;
		const conv = (n) => convertOctane(n, from, scale);
		return {
			settings: {
				...s.settings,
				octaneScale: scale
			},
			vehicles: s.vehicles.map((v) => ({
				...v,
				defaultBaseOctane: conv(v.defaultBaseOctane),
				defaultEthOctane: conv(v.defaultEthOctane)
			})),
			logs: s.logs.map((l) => ({
				...l,
				baseOctane: conv(l.baseOctane),
				ethOctane: conv(l.ethOctane),
				resultOctane: conv(l.resultOctane),
				octaneScale: scale
			}))
		};
	}),
	applyRegion: (regionId) => set((s) => {
		const region = REGIONS.find((r) => r.id === regionId);
		if (!region) return s;
		const from = s.settings.octaneScale;
		const conv = (n) => convertOctane(n, from, region.scale);
		return {
			vehicles: s.vehicles.map((v) => {
				const next = {
					...v,
					defaultBaseOctane: conv(v.defaultBaseOctane),
					defaultEthOctane: conv(v.defaultEthOctane)
				};
				if (v.id === s.selectedVehicleId) {
					next.defaultBaseE = region.baseE;
					next.defaultEthE = region.ethE;
					next.defaultBaseOctane = region.baseOct;
				}
				return next;
			}),
			settings: {
				...s.settings,
				volumeUnit: region.unit,
				octaneScale: region.scale
			},
			logs: s.logs.map((l) => ({
				...l,
				baseOctane: conv(l.baseOctane),
				ethOctane: conv(l.ethOctane),
				resultOctane: conv(l.resultOctane),
				octaneScale: region.scale
			}))
		};
	}),
	addLog: (log) => set((s) => ({
		logs: [log, ...s.logs],
		undoLogId: log.id
	})),
	updateLog: (log) => set((s) => ({ logs: s.logs.map((l) => l.id === log.id ? log : l) })),
	deleteLog: (id) => set((s) => ({
		logs: s.logs.filter((l) => l.id !== id),
		undoLogId: s.undoLogId === id ? null : s.undoLogId
	})),
	undoLastLog: () => set((s) => {
		const log = s.logs.find((l) => l.id === s.undoLogId);
		if (!log) return s;
		return {
			logs: s.logs.filter((l) => l.id !== log.id),
			undoLogId: null,
			vehicles: s.vehicles.map((v) => v.id === log.vehicleId ? {
				...v,
				lastEthanolPct: log.priorEthanolPct
			} : v)
		};
	}),
	setLastEthanol: (vehicleId, pct) => set((s) => ({ vehicles: s.vehicles.map((v) => v.id === vehicleId ? {
		...v,
		lastEthanolPct: pct
	} : v) })),
	armReminder: (message, minutes) => set({ pendingReminder: {
		fireAt: Date.now() + minutes * 6e4,
		message
	} }),
	clearReminderBanner: () => set({ reminderBanner: null }),
	consumeDueReminder: (now) => set((s) => {
		if (!s.pendingReminder) return s;
		if (s.pendingReminder.fireAt > now) return s;
		return {
			pendingReminder: null,
			reminderBanner: s.pendingReminder.message
		};
	}),
	migrate: () => set((s) => ({
		settings: {
			...defaultSettings,
			...s.settings,
			volumeUnit: normalizeUnit(String(s.settings.volumeUnit))
		},
		vehicles: s.vehicles.map((v) => ({
			...v,
			tunes: v.tunes?.length ? v.tunes : defaultTunes(),
			activeTuneId: v.activeTuneId || v.tunes?.[0]?.id || "tune-e30"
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
			...l
		}))
	})),
	replaceAll: (data) => set({
		vehicles: data.vehicles,
		logs: data.logs,
		settings: {
			...defaultSettings,
			...data.settings,
			volumeUnit: normalizeUnit(String(data.settings.volumeUnit))
		},
		selectedVehicleId: data.vehicles[0]?.id ?? "",
		undoLogId: null
	})
}), {
	name: "flexmix-v1",
	skipHydration: true,
	partialize: (s) => ({
		vehicles: s.vehicles,
		logs: s.logs,
		settings: s.settings,
		selectedVehicleId: s.selectedVehicleId,
		pendingReminder: s.pendingReminder
	})
}));
var DELAYS = [
	{
		m: 15,
		label: "15 min"
	},
	{
		m: 30,
		label: "30 min"
	},
	{
		m: 60,
		label: "1 hr"
	},
	{
		m: 120,
		label: "2 hr"
	}
];
function tap() {
	if (typeof navigator !== "undefined" && "vibrate" in navigator) try {
		navigator.vibrate(8);
	} catch {}
}
function chip(on) {
	return `h-12 rounded-xl px-3 text-sm ${on ? "bg-primary text-primary-fg" : "border border-border bg-surface"}`;
}
async function shareSummary(text) {
	if (typeof navigator !== "undefined" && typeof navigator.share === "function") try {
		await navigator.share({ text });
		return;
	} catch {}
	try {
		await navigator.clipboard.writeText(text);
	} catch {}
}
function FlexApp() {
	const [hydrated, setHydrated] = (0, import_react.useState)(true);
	const [tab, setTab] = (0, import_react.useState)("mix");
	(0, import_react.useEffect)(() => {
		useFlexStore.persist.rehydrate().then(() => {
			useFlexStore.getState().migrate();
			useFlexStore.getState().consumeDueReminder(Date.now());
			setHydrated(true);
		});
	}, []);
	const pending = useFlexStore((s) => s.pendingReminder);
	const banner = useFlexStore((s) => s.reminderBanner);
	const clearBanner = useFlexStore((s) => s.clearReminderBanner);
	(0, import_react.useEffect)(() => {
		if (!hydrated || !pending) return;
		const wait = pending.fireAt - Date.now();
		if (wait <= 0) {
			useFlexStore.getState().consumeDueReminder(Date.now());
			return;
		}
		const id = window.setTimeout(() => {
			const message = useFlexStore.getState().pendingReminder?.message;
			useFlexStore.getState().consumeDueReminder(Date.now());
			if (message && typeof Notification !== "undefined" && Notification.permission === "granted") try {
				new Notification("FlexMix", { body: message });
			} catch {}
		}, wait);
		return () => window.clearTimeout(id);
	}, [hydrated, pending]);
	const settings = useFlexStore((s) => s.settings);
	const undoLogId = useFlexStore((s) => s.undoLogId);
	const undoLastLog = useFlexStore((s) => s.undoLastLog);
	(0, import_react.useEffect)(() => {
		if (!settings.keepAwake || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
		let released = false;
		let sentinel = null;
		navigator.wakeLock.request("screen").then((lock) => {
			if (released) lock.release();
			else sentinel = lock;
		}).catch(() => void 0);
		return () => {
			released = true;
			sentinel?.release();
		};
	}, [settings.keepAwake]);
	if (!hydrated) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		"data-theme": settings.theme,
		"data-accent": settings.accent,
		className: "mx-auto flex min-h-dvh w-full max-w-lg flex-col bg-bg text-fg",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", {
				className: "flex items-end justify-between px-4 pt-5 pb-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "font-mono text-xs tracking-[0.22em] text-primary uppercase",
					children: "On device"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
					className: "font-display text-3xl leading-none",
					children: "FlexMix"
				})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "max-w-40 text-right text-xs leading-snug text-muted",
					children: "Blend math, octane estimate, fuel log. No account."
				})]
			}),
			banner && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "mx-4 mb-3 flex items-start gap-3 rounded-xl border border-primary/40 bg-primary/10 px-3 py-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Droplets, { className: "mt-0.5 size-5 shrink-0 text-primary" }),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "flex-1 text-sm",
						children: banner
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "text-sm text-primary",
						onClick: clearBanner,
						children: "Dismiss"
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("main", {
				className: "flex-1 px-4 pb-28",
				children: [
					tab === "mix" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MixTab, {}),
					tab === "vehicles" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(VehiclesTab, {}),
					tab === "history" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(HistoryTab, {}),
					tab === "settings" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SettingsTab, {})
				]
			}),
			undoLogId && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "fixed inset-x-0 bottom-20 z-30 mx-auto flex w-full max-w-lg items-center justify-between gap-3 px-4",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex h-12 flex-1 items-center justify-between rounded-xl bg-primary px-4 text-primary-fg shadow",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "text-sm font-semibold",
						children: "Fill logged"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "h-10 px-2 text-sm font-semibold underline",
						onClick: () => {
							tap();
							undoLastLog();
						},
						children: "Undo"
					})]
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("nav", {
				className: "fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-lg border-t border-border bg-bg/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("ul", {
					className: "grid grid-cols-4 gap-1",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TabButton, {
							id: "mix",
							tab,
							setTab,
							icon: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Droplets, { className: "size-5" }),
							label: "Mix"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TabButton, {
							id: "vehicles",
							tab,
							setTab,
							icon: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Car, { className: "size-5" }),
							label: "Cars"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TabButton, {
							id: "history",
							tab,
							setTab,
							icon: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(History, { className: "size-5" }),
							label: "Log"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TabButton, {
							id: "settings",
							tab,
							setTab,
							icon: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Settings, { className: "size-5" }),
							label: "Setup"
						})
					]
				})
			})
		]
	});
}
function TabButton({ id, tab, setTab, icon, label }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
		type: "button",
		onClick: () => setTab(id),
		className: `flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-xl text-xs ${tab === id ? "bg-surface text-primary" : "text-muted"}`,
		children: [icon, label]
	}) });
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
	const [levelMode, setLevelMode] = (0, import_react.useState)("percent");
	const [levelPercent, setLevelPercent] = (0, import_react.useState)(25);
	const [remainDisplay, setRemainDisplay] = (0, import_react.useState)("10");
	const [currentE, setCurrentE] = (0, import_react.useState)(vehicle?.lastEthanolPct ?? 10);
	const [baseE, setBaseE] = (0, import_react.useState)(vehicle?.defaultBaseE ?? 10);
	const [ethE, setEthE] = (0, import_react.useState)(vehicle?.defaultEthE ?? 85);
	const [baseOct, setBaseOct] = (0, import_react.useState)(vehicle?.defaultBaseOctane ?? 91);
	const [ethOct, setEthOct] = (0, import_react.useState)(vehicle?.defaultEthOctane ?? 105);
	const [targetE, setTargetE] = (0, import_react.useState)(vehicle?.defaultTargetE ?? 30);
	const [notes, setNotes] = (0, import_react.useState)("");
	const [saved, setSaved] = (0, import_react.useState)(null);
	const [mixMode, setMixMode] = (0, import_react.useState)("fill");
	const [partial, setPartial] = (0, import_react.useState)(false);
	const [partialDisplay, setPartialDisplay] = (0, import_react.useState)("20");
	const [splashKind, setSplashKind] = (0, import_react.useState)("ethanol");
	const [splashDisplay, setSplashDisplay] = (0, import_react.useState)("10");
	const [tuneId, setTuneId] = (0, import_react.useState)(vehicle?.activeTuneId ?? "tune-e30");
	const [station, setStation] = (0, import_react.useState)("");
	const [pumpNo, setPumpNo] = (0, import_react.useState)("");
	const [ltft, setLtft] = (0, import_react.useState)("");
	const [stft, setStft] = (0, import_react.useState)("");
	const [eca, setEca] = (0, import_react.useState)("");
	const [showTester, setShowTester] = (0, import_react.useState)(false);
	const [sampleMl, setSampleMl] = (0, import_react.useState)("100");
	const [waterMl, setWaterMl] = (0, import_react.useState)("50");
	const [gasMl, setGasMl] = (0, import_react.useState)("15");
	const unitRef = (0, import_react.useRef)(settings.volumeUnit);
	const scaleRef = (0, import_react.useRef)(settings.octaneScale);
	(0, import_react.useEffect)(() => {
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
	(0, import_react.useEffect)(() => {
		if (unitRef.current === settings.volumeUnit) return;
		const prev = unitRef.current;
		unitRef.current = settings.volumeUnit;
		const conv = (raw) => String(roundDisp(litersToDisplay(displayToLiters(Number(raw) || 0, prev), settings.volumeUnit)));
		setRemainDisplay((raw) => conv(raw));
		setPartialDisplay((raw) => conv(raw));
		setSplashDisplay((raw) => conv(raw));
	}, [settings.volumeUnit]);
	(0, import_react.useEffect)(() => {
		if (scaleRef.current === settings.octaneScale) return;
		const from = scaleRef.current;
		scaleRef.current = settings.octaneScale;
		setBaseOct((n) => convertOctane(n, from, settings.octaneScale));
		setEthOct((n) => convertOctane(n, from, settings.octaneScale));
	}, [settings.octaneScale]);
	const unit = settings.volumeUnit;
	const usable = vehicle ? usableCapacityL(vehicle.tankCapacityL, vehicle.calibrationOffsetL) : 0;
	const blend = (0, import_react.useMemo)(() => {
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
			fillLimitL: partial && mixMode === "fill" ? displayToLiters(Number(partialDisplay) || 0, unit) : null
		});
	}, [
		vehicle,
		usable,
		levelMode,
		levelPercent,
		remainDisplay,
		unit,
		currentE,
		baseE,
		ethE,
		targetE,
		partial,
		partialDisplay,
		mixMode
	]);
	const splash = (0, import_react.useMemo)(() => {
		if (!blend || mixMode !== "splash") return null;
		return calculateSplash({
			currentVolumeL: blend.currentVolumeL,
			currentEthanolPct: currentE,
			baseEthanolPct: baseE,
			ethanolFuelPct: ethE,
			targetEthanolPct: targetE,
			alreadyPumpedL: displayToLiters(Number(splashDisplay) || 0, unit),
			alreadyKind: splashKind
		});
	}, [
		blend,
		mixMode,
		currentE,
		baseE,
		ethE,
		targetE,
		splashDisplay,
		splashKind,
		unit
	]);
	const plan = splash ? {
		ok: splash.ok,
		reason: splash.reason,
		baseToAddL: splash.baseToAddL,
		ethanolToAddL: splash.ethanolToAddL,
		totalFillL: splash.baseToAddL + splash.ethanolToAddL,
		resultingEthanolPct: splash.resultingEthanolPct,
		currentVolumeL: blend?.currentVolumeL ?? 0,
		spaceL: blend?.spaceL ?? 0
	} : blend;
	const octane = (0, import_react.useMemo)(() => {
		if (!plan) return 0;
		return estimateOctane({
			currentVolumeL: plan.currentVolumeL,
			baseToAddL: plan.baseToAddL,
			ethanolToAddL: plan.ethanolToAddL,
			currentEthanolPct: currentE,
			baseEthanolPct: baseE,
			ethanolFuelPct: ethE,
			baseOctane: baseOct,
			ethanolOctane: ethOct
		});
	}, [
		plan,
		currentE,
		baseE,
		ethE,
		baseOct,
		ethOct
	]);
	const tune = vehicle?.tunes?.find((t) => t.id === tuneId) ?? vehicle?.tunes?.[0];
	const lowBlend = (0, import_react.useMemo)(() => {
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
			fillLimitL: partial && mixMode === "fill" ? displayToLiters(Number(partialDisplay) || 0, unit) : null
		});
	}, [
		vehicle,
		usable,
		levelMode,
		levelPercent,
		remainDisplay,
		unit,
		currentE,
		baseE,
		ethE,
		partial,
		partialDisplay,
		mixMode
	]);
	if (!vehicle || !blend || !plan) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(EmptyCars, {});
	const guard = tune ? blendGuardrail(plan.resultingEthanolPct, tune.minE, tune.maxE, lowBlend?.resultingEthanolPct ?? plan.resultingEthanolPct) : null;
	const cost = settings.showPrices ? plan.baseToAddL * settings.basePricePerL + plan.ethanolToAddL * settings.ethPricePerL : 0;
	const summary = [
		`FlexMix · ${vehicle.name}`,
		tune ? `Tune: ${tune.name}` : "",
		`Pump ${formatVolume(plan.ethanolToAddL, unit)} ethanol (E${ethE}) + ${formatVolume(plan.baseToAddL, unit)} base (E${baseE})`,
		`Result E${plan.resultingEthanolPct.toFixed(1)} · est ${octane.toFixed(1)} ${settings.octaneScale} (approx)`,
		settings.showPrices && cost > 0 ? `Est. cost ${cost.toFixed(2)}` : "",
		station ? `Station ${station}${pumpNo ? ` pump ${pumpNo}` : ""}` : ""
	].filter(Boolean).join("\n");
	function logFill() {
		if (!vehicle || !plan.ok) return;
		tap();
		const log = {
			id: newId("fill"),
			vehicleId: vehicle.id,
			createdAt: (/* @__PURE__ */ new Date()).toISOString(),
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
			priorEthanolPct: currentE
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
			if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
		}
	}
	const tester = ethanolFromSeparation(Number(sampleMl) || 0, Number(waterMl) || 0, Number(gasMl) || 0);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col gap-4",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "text-xs tracking-wide text-muted uppercase",
					children: "Vehicle"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", {
					className: "field",
					value: vehicle.id,
					onChange: (e) => setSelected(e.target.value),
					children: vehicles.map((v) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", {
						value: v.id,
						children: [v.name, v.make ? ` · ${v.make}` : ""]
					}, v.id))
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "grid grid-cols-2 gap-2",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					onClick: () => {
						tap();
						setMixMode("fill");
					},
					className: chip(mixMode === "fill"),
					children: "Fill tank"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					onClick: () => {
						tap();
						setMixMode("splash");
					},
					className: chip(mixMode === "splash"),
					children: "Splash / trim"
				})]
			}),
			!!vehicle.tunes?.length && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
				className: "flex flex-col gap-1.5",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "text-xs tracking-wide text-muted uppercase",
						children: "Tune"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", {
						className: "field",
						value: tune?.id ?? "",
						onChange: (e) => {
							const next = vehicle.tunes.find((t) => t.id === e.target.value);
							setTuneId(e.target.value);
							if (next) setTargetE(next.targetE);
						},
						children: vehicle.tunes.map((t) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", {
							value: t.id,
							children: [
								t.name,
								" · E",
								t.minE,
								"–",
								t.maxE
							]
						}, t.id))
					}),
					tune?.notes && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-xs text-muted",
						children: tune.notes
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
				className: "text-sm text-muted",
				children: [
					"Usable tank ",
					formatVolume(usable, unit),
					vehicle.reserveL > 0 ? ` · reserve ${formatVolume(vehicle.reserveL, unit)} at empty gauge` : "",
					vehicle.calibrationOffsetL !== 0 ? ` · gauge offset ${vehicle.calibrationOffsetL > 0 ? "+" : ""}${formatVolume(Math.abs(vehicle.calibrationOffsetL), unit)}` : ""
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "surface flex flex-col gap-3 p-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "grid grid-cols-2 gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: `h-12 rounded-lg text-sm ${levelMode === "percent" ? "bg-primary text-primary-fg" : "bg-bg text-fg"}`,
							onClick: () => setLevelMode("percent"),
							children: "Gauge %"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: `h-12 rounded-lg text-sm ${levelMode === "volume" ? "bg-primary text-primary-fg" : "bg-bg text-fg"}`,
							onClick: () => setLevelMode("volume"),
							children: [
								"Volume left (",
								unit,
								")"
							]
						})]
					}),
					levelMode === "percent" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
						className: "flex flex-col gap-2",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
								className: "flex justify-between text-sm",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Current fuel level" }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "font-mono text-primary",
									children: [levelPercent, "%"]
								})]
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
								type: "range",
								min: 0,
								max: 100,
								value: levelPercent,
								onChange: (e) => setLevelPercent(Number(e.target.value)),
								className: "accent-primary h-12 w-full"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
								className: "field",
								inputMode: "decimal",
								value: levelPercent,
								onChange: (e) => setLevelPercent(clampNum(e.target.value, 0, 100))
							})
						]
					}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: `Volume remaining (${unit})`,
						value: remainDisplay,
						onChange: setRemainDisplay
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "text-xs text-muted",
						children: [
							"About ",
							formatVolume(blend.currentVolumeL, unit),
							" on board · room for ",
							formatVolume(blend.spaceL, unit)
						]
					}),
					mixMode === "fill" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex flex-col gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: chip(partial),
							onClick: () => {
								tap();
								setPartial((p) => !p);
							},
							children: partial ? "Custom fill volume on" : "Custom fill volume (partial)"
						}), partial && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
							label: `Add only this much (${unitShort(unit)})`,
							value: partialDisplay,
							onChange: setPartialDisplay
						})]
					}),
					mixMode === "splash" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex flex-col gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "grid grid-cols-2 gap-2",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: chip(splashKind === "ethanol"),
								onClick: () => setSplashKind("ethanol"),
								children: "Already pumped ethanol"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: chip(splashKind === "base"),
								onClick: () => setSplashKind("base"),
								children: "Already pumped base"
							})]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
							label: `Already pumped (${unitShort(unit)})`,
							value: splashDisplay,
							onChange: setSplashDisplay
						})]
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "grid grid-cols-2 gap-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Tank ethanol %",
						value: currentE,
						onChange: setCurrentE,
						max: 100
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Target ethanol % (custom)",
						value: targetE,
						onChange: setTargetE,
						max: 100
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Base pump E%",
						value: baseE,
						onChange: setBaseE,
						max: 100
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Ethanol pump E%",
						value: ethE,
						onChange: setEthE,
						max: 100
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: `Base octane (${settings.octaneScale})`,
						value: baseOct,
						onChange: setBaseOct,
						max: 130
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: `Ethanol octane (${settings.octaneScale})`,
						value: ethOct,
						onChange: setEthOct,
						max: 130
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "flex flex-wrap gap-2",
				children: [
					20,
					30,
					40,
					50,
					85
				].map((n) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					onClick: () => setTargetE(n),
					className: `h-12 min-w-16 rounded-full px-3 text-sm ${targetE === n ? "bg-primary text-primary-fg" : "border border-border bg-surface"}`,
					children: ["E", n]
				}, n))
			}),
			settings.seasonalNote && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-sm leading-snug text-muted",
				children: settings.seasonalNote
			}),
			!plan.ok && plan.reason && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex gap-3 rounded-xl border border-warn/50 bg-warn/10 px-3 py-3 text-sm",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TriangleAlert, { className: "mt-0.5 size-5 shrink-0 text-warn" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: plan.reason })]
			}),
			guard && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex gap-3 rounded-xl border border-warn/50 bg-warn/10 px-3 py-3 text-sm",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TriangleAlert, { className: "mt-0.5 size-5 shrink-0 text-warn" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: guard })]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "grid grid-cols-2 gap-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ResultCard, {
						kicker: "Pump ethanol",
						value: formatVolume(plan.ethanolToAddL, unit)
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ResultCard, {
						kicker: "Pump base",
						value: formatVolume(plan.baseToAddL, unit)
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ResultCard, {
						kicker: "Total fill",
						value: formatVolume(plan.totalFillL, unit)
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ResultCard, {
						kicker: "Resulting E%",
						value: `E${plan.resultingEthanolPct.toFixed(1)}`
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "surface col-span-2 p-4",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
								className: "text-xs tracking-wide text-muted uppercase",
								children: "Estimated octane"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
								className: "font-mono text-4xl text-primary",
								children: octane.toFixed(1)
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
								className: "text-xs text-muted",
								children: [
									"Estimate only · ",
									settings.octaneScale,
									". RON ≈ AKI × 1.045 is an approximation, not a lab rating."
								]
							})
						]
					}),
					settings.showPrices && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "surface col-span-2 p-4",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "text-xs tracking-wide text-muted uppercase",
							children: "Estimated cost"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "font-mono text-3xl",
							children: cost.toFixed(2)
						})]
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				className: "h-12 rounded-xl border border-border text-sm",
				onClick: () => setShowTester((v) => !v),
				children: showTester ? "Hide ethanol tester" : "Test kit / ethanol tester"
			}),
			showTester && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "surface flex flex-col gap-3 p-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-sm text-muted",
						children: "Shake a measured fuel sample with water. Enter the gasoline still floating on top. Ethanol % ≈ (sample − gasoline layer) / sample."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "grid grid-cols-3 gap-2",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
								label: "Sample",
								value: sampleMl,
								onChange: setSampleMl
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
								label: "Water",
								value: waterMl,
								onChange: setWaterMl
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
								label: "Gas layer",
								value: gasMl,
								onChange: setGasMl
							})
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-sm",
						children: tester.note
					}),
					tester.ok && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "h-12 rounded-lg bg-primary text-primary-fg",
						onClick: () => {
							tap();
							setEthE(tester.ethanolPct);
						},
						children: [
							"Use E",
							tester.ethanolPct.toFixed(1),
							" as ethanol pump"
						]
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "grid grid-cols-2 gap-2",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "Station",
						value: station,
						onChange: setStation
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "Pump #",
						value: pumpNo,
						onChange: setPumpNo
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "LTFT %",
						value: ltft,
						onChange: setLtft
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "STFT %",
						value: stft,
						onChange: setStft
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "ECA / sensor E%",
						value: eca,
						onChange: setEca
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
				label: "Notes (optional)",
				value: notes,
				onChange: setNotes
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				className: "h-12 rounded-xl border border-border",
				onClick: () => {
					tap();
					shareSummary(summary);
				},
				children: "Share fill"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				className: `h-12 rounded-xl border border-border ${settings.keepAwake ? "bg-primary text-primary-fg" : ""}`,
				onClick: () => {
					tap();
					useFlexStore.getState().updateSettings({ keepAwake: !settings.keepAwake });
				},
				children: settings.keepAwake ? "Screen staying awake" : "Keep screen awake"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				disabled: !plan.ok,
				onClick: logFill,
				className: "h-14 rounded-xl bg-primary text-base font-semibold text-primary-fg disabled:opacity-40",
				children: "Log this fill"
			}),
			saved && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-sm text-primary",
				children: saved
			})
		]
	});
}
function ResultCard({ kicker, value }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "surface p-4",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "text-xs tracking-wide text-muted uppercase",
			children: kicker
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "font-mono text-2xl leading-tight",
			children: value
		})]
	});
}
function VehiclesTab() {
	const vehicles = useFlexStore((s) => s.vehicles);
	const upsert = useFlexStore((s) => s.upsertVehicle);
	const remove = useFlexStore((s) => s.deleteVehicle);
	const unit = useFlexStore((s) => s.settings.volumeUnit);
	const [editing, setEditing] = (0, import_react.useState)(null);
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
			activeTuneId: "tune-e30"
		});
	}
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col gap-3",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
				type: "button",
				onClick: startNew,
				className: "flex h-14 items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-fg",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Plus, { className: "size-5" }), " Add vehicle"]
			}),
			vehicles.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(EmptyCars, {}),
			vehicles.map((v) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("article", {
				className: "surface flex flex-col gap-2 p-4",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-start justify-between gap-3",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
							className: "text-lg font-semibold",
							children: v.name || "Untitled"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "text-sm text-muted",
							children: [
								v.year,
								v.make,
								v.model
							].filter(Boolean).join(" ") || "No make listed"
						})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
							className: "font-mono text-sm text-primary",
							children: ["E", v.defaultTargetE]
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "text-sm text-muted",
						children: [
							"Tank ",
							formatVolume(usableCapacityL(v.tankCapacityL, v.calibrationOffsetL), unit),
							" usable · last tank E",
							v.lastEthanolPct
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "grid grid-cols-2 gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "h-12 rounded-lg border border-border",
							onClick: () => setEditing(v),
							children: "Edit"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: "flex h-12 items-center justify-center gap-2 rounded-lg border border-warn/40 text-warn",
							onClick: () => {
								if (window.confirm(`Delete ${v.name || "this vehicle"} and its fill logs?`)) remove(v.id);
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Trash2, { className: "size-4" }), " Delete"]
						})]
					})
				]
			}, v.id)),
			editing && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(VehicleForm, {
				initial: editing,
				unit,
				onCancel: () => setEditing(null),
				onSave: (v) => {
					upsert(v);
					setEditing(null);
				}
			})
		]
	});
}
function VehicleForm({ initial, unit, onSave, onCancel }) {
	const [v, setV] = (0, import_react.useState)(initial);
	const set = (patch) => setV((cur) => ({
		...cur,
		...patch
	}));
	const tankDisp = roundDisp(litersToDisplay(v.tankCapacityL, unit));
	const offDisp = roundDisp(litersToDisplay(Math.abs(v.calibrationOffsetL), unit));
	const resDisp = roundDisp(litersToDisplay(v.reserveL, unit));
	const sign = v.calibrationOffsetL < 0 ? -1 : 1;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
		className: "surface flex flex-col gap-3 p-4",
		onSubmit: (e) => {
			e.preventDefault();
			if (!v.name.trim()) return;
			onSave({
				...v,
				name: v.name.trim()
			});
		},
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
				className: "text-lg font-semibold",
				children: initial.name ? "Edit vehicle" : "New vehicle"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
				label: "Name / nickname",
				value: v.name,
				onChange: (name) => set({ name })
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "grid grid-cols-3 gap-2",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "Make",
						value: v.make,
						onChange: (make) => set({ make })
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "Model",
						value: v.model,
						onChange: (model) => set({ model })
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "Year",
						value: v.year,
						onChange: (year) => set({ year })
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
				label: `Stated tank (${unit})`,
				value: String(tankDisp),
				onChange: (raw) => set({ tankCapacityL: displayToLiters(Number(raw) || 0, unit) })
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
				className: "flex flex-col gap-1.5 text-sm",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
						className: "text-muted",
						children: [
							"Calibration offset (",
							unit,
							")"
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "grid grid-cols-[auto_1fr] gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "h-12 w-14 rounded-lg border border-border font-mono",
							onClick: () => set({ calibrationOffsetL: -Math.abs(v.calibrationOffsetL || 0) || -displayToLiters(1, unit) }),
							children: sign < 0 ? "−" : "+"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
							className: "field",
							inputMode: "decimal",
							value: offDisp,
							onChange: (e) => {
								const mag = displayToLiters(Number(e.target.value) || 0, unit);
								set({ calibrationOffsetL: sign * mag });
							}
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "text-xs text-muted",
						children: "Positive adds fillable volume the gauge under-reads."
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
				label: `Reserve at empty gauge (${unit})`,
				value: String(resDisp),
				onChange: (raw) => set({ reserveL: displayToLiters(Number(raw) || 0, unit) })
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "grid grid-cols-2 gap-2",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Default base E%",
						value: v.defaultBaseE,
						onChange: (n) => set({ defaultBaseE: n }),
						max: 100
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Base octane",
						value: v.defaultBaseOctane,
						onChange: (n) => set({ defaultBaseOctane: n }),
						max: 130
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Default ethanol E%",
						value: v.defaultEthE,
						onChange: (n) => set({ defaultEthE: n }),
						max: 100
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Ethanol octane",
						value: v.defaultEthOctane,
						onChange: (n) => set({ defaultEthOctane: n }),
						max: 130
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Default target E%",
						value: v.defaultTargetE,
						onChange: (n) => set({ defaultTargetE: n }),
						max: 100
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
						label: "Known tank E%",
						value: v.lastEthanolPct,
						onChange: (n) => set({ lastEthanolPct: n }),
						max: 100
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TuneEditor, {
				tunes: v.tunes?.length ? v.tunes : defaultTunes(),
				activeTuneId: v.activeTuneId || "tune-e30",
				onChange: (tunes, activeTuneId) => set({
					tunes,
					activeTuneId
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "submit",
				className: "h-14 rounded-xl bg-primary font-semibold text-primary-fg",
				children: "Save vehicle"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				onClick: onCancel,
				className: "h-12 text-sm text-muted",
				children: "Cancel"
			})
		]
	});
}
function TuneEditor({ tunes, activeTuneId, onChange }) {
	const [draftId, setDraftId] = (0, import_react.useState)(null);
	function addTune() {
		const id = newId("tune");
		const next = {
			id,
			name: "New map",
			targetE: 30,
			minE: 25,
			maxE: 35,
			notes: ""
		};
		onChange([...tunes, next], activeTuneId || id);
		setDraftId(id);
	}
	function updateTune(id, patch) {
		onChange(tunes.map((t) => t.id === id ? {
			...t,
			...patch
		} : t), activeTuneId);
	}
	function removeTune(id) {
		if (tunes.length <= 1) return;
		const next = tunes.filter((t) => t.id !== id);
		onChange(next, activeTuneId === id ? next[0].id : activeTuneId);
		if (draftId === id) setDraftId(null);
	}
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col gap-2 border-t border-border pt-3",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex items-center justify-between",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", {
					className: "font-semibold",
					children: "Tunes / maps"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					className: "text-sm text-primary",
					onClick: addTune,
					children: "+ Add tune"
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", {
				className: "flex flex-col gap-2",
				children: tunes.map((t) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", {
					className: "flex flex-col gap-2 rounded-xl border border-border p-3",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-center gap-2",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
								type: "radio",
								name: "active-tune",
								checked: activeTuneId === t.id,
								onChange: () => onChange(tunes, t.id),
								className: "size-4",
								"aria-label": `Active tune ${t.name}`
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "flex-1 text-left text-sm font-medium",
								onClick: () => setDraftId(draftId === t.id ? null : t.id),
								children: [
									t.name || "Untitled",
									" · E",
									t.targetE,
									/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
										className: "text-muted",
										children: [
											" (",
											t.minE,
											"–",
											t.maxE,
											")"
										]
									})
								]
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "text-xs text-warn disabled:opacity-40",
								disabled: tunes.length <= 1,
								onClick: () => removeTune(t.id),
								children: "Delete"
							})
						]
					}), draftId === t.id && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "grid grid-cols-2 gap-2",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
								label: "Name",
								value: t.name,
								onChange: (name) => updateTune(t.id, { name })
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
								label: "Target E%",
								value: t.targetE,
								onChange: (n) => updateTune(t.id, { targetE: n }),
								max: 100
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
								label: "Min E%",
								value: t.minE,
								onChange: (n) => updateTune(t.id, { minE: n }),
								max: 100
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
								label: "Max E%",
								value: t.maxE,
								onChange: (n) => updateTune(t.id, { maxE: n }),
								max: 100
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								className: "col-span-2",
								children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
									label: "Notes",
									value: t.notes,
									onChange: (notes) => updateTune(t.id, { notes })
								})
							})
						]
					})]
				}, t.id))
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-xs text-muted",
				children: "Radio selects the active tune. Expand a row to edit."
			})
		]
	});
}
function HistoryTab() {
	const logs = useFlexStore((s) => s.logs);
	const vehicles = useFlexStore((s) => s.vehicles);
	const unit = useFlexStore((s) => s.settings.volumeUnit);
	const updateLog = useFlexStore((s) => s.updateLog);
	const deleteLog = useFlexStore((s) => s.deleteLog);
	const [filter, setFilter] = (0, import_react.useState)("all");
	const [editing, setEditing] = (0, import_react.useState)(null);
	const shown = logs.filter((l) => filter === "all" || l.vehicleId === filter);
	const avg = shown.length === 0 ? 0 : shown.reduce((a, l) => a + l.resultE, 0) / shown.length;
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
			"notes"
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
				csv(l.notes)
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
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col gap-3",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "text-xs tracking-wide text-muted uppercase",
					children: "Filter"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", {
					className: "field",
					value: filter,
					onChange: (e) => setFilter(e.target.value),
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
						value: "all",
						children: "All vehicles"
					}), vehicles.map((v) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
						value: v.id,
						children: v.name
					}, v.id))]
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "surface grid grid-cols-3 gap-2 p-3 text-center",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "font-mono text-2xl",
						children: shown.length
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-xs text-muted",
						children: "Fills"
					})] }),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "font-mono text-2xl",
						children: shown.length ? `E${avg.toFixed(0)}` : "—"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-xs text-muted",
						children: "Avg blend"
					})] }),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "font-mono text-sm leading-8",
						children: last ? shortDate(last.createdAt) : "—"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-xs text-muted",
						children: "Last fill"
					})] })
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				disabled: shown.length === 0,
				onClick: exportCsv,
				className: "h-12 rounded-xl border border-border disabled:opacity-40",
				children: "Export CSV"
			}),
			shown.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "py-8 text-center text-sm text-muted",
				children: "No fill-ups yet. Log one from Mix."
			}),
			shown.map((l) => {
				const name = vehicles.find((v) => v.id === l.vehicleId)?.name ?? "Removed vehicle";
				return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("article", {
					className: "surface flex flex-col gap-1 p-4",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "flex items-baseline justify-between gap-2",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
								className: "font-semibold",
								children: name
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("time", {
								className: "text-xs text-muted",
								children: new Date(l.createdAt).toLocaleString()
							})]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
							className: "font-mono text-sm",
							children: [
								"Base ",
								formatVolume(l.baseVolumeL, unit),
								" · Eth ",
								formatVolume(l.ethVolumeL, unit)
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
							className: "text-sm",
							children: [
								"Pumps E",
								l.baseE,
								" / E",
								l.ethE,
								" → ",
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "text-primary",
									children: ["E", l.resultE.toFixed(1)]
								}),
								" · ",
								"est ",
								l.resultOctane.toFixed(1),
								" ",
								l.octaneScale
							]
						}),
						l.notes && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "text-sm text-muted",
							children: l.notes
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "mt-2 grid grid-cols-2 gap-2",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "h-12 rounded-lg border border-border",
								onClick: () => setEditing(l),
								children: "Edit"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "h-12 rounded-lg border border-warn/40 text-warn",
								onClick: () => {
									if (window.confirm("Delete this fill?")) deleteLog(l.id);
								},
								children: "Delete"
							})]
						})
					]
				}, l.id);
			}),
			editing && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LogEditor, {
				log: editing,
				unit,
				onCancel: () => setEditing(null),
				onSave: (log) => {
					updateLog(log);
					setEditing(null);
				}
			})
		]
	});
}
function LogEditor({ log, unit, onSave, onCancel }) {
	const [draft, setDraft] = (0, import_react.useState)(log);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
		className: "surface flex flex-col gap-3 p-4",
		onSubmit: (e) => {
			e.preventDefault();
			onSave(draft);
		},
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
				className: "font-semibold",
				children: "Edit fill"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
				label: `Base added (${unit})`,
				value: String(roundDisp(litersToDisplay(draft.baseVolumeL, unit))),
				onChange: (raw) => setDraft({
					...draft,
					baseVolumeL: displayToLiters(Number(raw) || 0, unit)
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
				label: `Ethanol added (${unit})`,
				value: String(roundDisp(litersToDisplay(draft.ethVolumeL, unit))),
				onChange: (raw) => setDraft({
					...draft,
					ethVolumeL: displayToLiters(Number(raw) || 0, unit)
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "grid grid-cols-2 gap-2",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
					label: "Result E%",
					value: draft.resultE,
					onChange: (n) => setDraft({
						...draft,
						resultE: n
					}),
					max: 100
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(NumField, {
					label: "Est. octane",
					value: draft.resultOctane,
					onChange: (n) => setDraft({
						...draft,
						resultOctane: n
					}),
					max: 130
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
				label: "Notes",
				value: draft.notes,
				onChange: (notes) => setDraft({
					...draft,
					notes
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "submit",
				className: "h-14 rounded-xl bg-primary font-semibold text-primary-fg",
				children: "Save changes"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				className: "h-12 text-sm text-muted",
				onClick: onCancel,
				children: "Cancel"
			})
		]
	});
}
function SettingsTab() {
	const settings = useFlexStore((s) => s.settings);
	const update = useFlexStore((s) => s.updateSettings);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col gap-4",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "surface flex flex-col gap-3 p-4",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
						className: "font-semibold",
						children: "Units"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "grid grid-cols-2 gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Toggle, {
							on: settings.volumeUnit === "L",
							onClick: () => update({ volumeUnit: "L" }),
							children: "Litres"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Toggle, {
							on: settings.volumeUnit === "gal",
							onClick: () => update({ volumeUnit: "gal" }),
							children: "US gallons"
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "grid grid-cols-2 gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Toggle, {
							on: settings.octaneScale === "AKI",
							onClick: () => update({ octaneScale: "AKI" }),
							children: "AKI (91/93)"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Toggle, {
							on: settings.octaneScale === "RON",
							onClick: () => update({ octaneScale: "RON" }),
							children: "RON (95/98)"
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-xs leading-snug text-muted",
						children: "Switching AKI and RON does not rewrite your numbers. A rough rule of thumb is AKI ≈ RON − 4, but pump MON is unknown, so FlexMix will not invent a conversion."
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "surface flex flex-col gap-3 p-4",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
						className: "font-semibold",
						children: "Post-fill reminder"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: `h-12 rounded-lg ${settings.reminderEnabled ? "bg-primary text-primary-fg" : "border border-border"}`,
						onClick: () => {
							const next = !settings.reminderEnabled;
							update({ reminderEnabled: next });
							if (next && typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
						},
						children: settings.reminderEnabled ? "Reminder on" : "Reminder off"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "grid grid-cols-4 gap-2",
						children: DELAYS.map((d) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => update({ reminderMinutes: d.m }),
							className: `h-12 rounded-lg text-sm ${settings.reminderMinutes === d.m ? "bg-primary text-primary-fg" : "border border-border"}`,
							children: d.label
						}, d.m))
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
						label: "Message",
						value: settings.reminderMessage,
						onChange: (reminderMessage) => update({ reminderMessage })
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-xs leading-snug text-muted",
						children: "The reminder fires while FlexMix is open. If you leave and come back after it is due, it shows at the top of the app. This browser cannot wake the phone the way a native local notification can."
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "surface flex flex-col gap-3 p-4",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
					className: "font-semibold",
					children: "Seasonal ethanol note"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Field, {
					label: "Shown on the mix screen",
					value: settings.seasonalNote,
					onChange: (seasonalNote) => update({ seasonalNote })
				})]
			})
		]
	});
}
function Toggle({ on, onClick, children }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
		type: "button",
		onClick,
		className: `h-12 rounded-lg text-sm ${on ? "bg-primary text-primary-fg" : "border border-border"}`,
		children
	});
}
function Field({ label, value, onChange }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
		className: "flex flex-col gap-1.5 text-sm",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
			className: "text-muted",
			children: label
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
			className: "field",
			value,
			onChange: (e) => onChange(e.target.value)
		})]
	});
}
function NumField({ label, value, onChange, max }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
		className: "flex flex-col gap-1.5 text-sm",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
			className: "text-muted",
			children: label
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
			className: "field font-mono",
			inputMode: "decimal",
			value: Number.isFinite(value) ? value : 0,
			onChange: (e) => onChange(clampNum(e.target.value, 0, max))
		})]
	});
}
function EmptyCars() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
		className: "py-8 text-center text-sm text-muted",
		children: "Add a vehicle under Cars to start blending."
	});
}
function clampNum(raw, min, max) {
	const n = Number(raw);
	if (!Number.isFinite(n)) return min;
	return Math.min(max, Math.max(min, n));
}
function roundDisp(n) {
	return Math.round(n * 100) / 100;
}
function shortDate(iso) {
	const d = new Date(iso);
	return `${d.getMonth() + 1}/${d.getDate()}`;
}
function csv(s) {
	if (/[",\n]/.test(s)) return `"${s.replaceAll("\"", "\"\"")}"`;
	return s;
}
function Home() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(FlexApp, {});
}
export { Home as component };
