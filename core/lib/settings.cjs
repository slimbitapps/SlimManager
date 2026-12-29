'use strict';
/** Einstellungen als JSON-Datei im Benutzerordner. Schreibt sicher (erst Temp-Datei, dann umbenennen). */
const fs = require('node:fs');
const path = require('node:path');
const { cleanLayout, cleanLook, cleanOverlay } = require('./layout.cjs');
const { DEFAULT_EXCEPTIONS, LEVELS } = require('./boost.cjs');

// Mac: ohne Admin-Rechte gibt es weder Energieplan noch Kern-Begrenzung – dafür pausiert "Hoch" beim Zocken ruhende Apps.
// Windows: "Hoch" hält auch Dienste an und fragt nach Admin-Rechten – das soll man selbst wählen.
const gameLevel = (platform = process.platform) => (platform === 'darwin' ? 'high' : 'standard');

const DEFAULTS = {
  version: 3,
  onboarded: false,
  prefs: { lang: '', theme: 'system', mode: 'simple' },
  // Aussehen des Dashboards (Skin, Hintergrund, Farben …)
  look: { skin: 'neon', accent: '', bg: 'aurora', bgImage: false, dim: 0.45, blur: 0, cardAlpha: 0.72, radius: 16, font: 'system', rgb: false, anim: false, decimals: 0 },
  // null = Standard-Layout des Skins
  layout: { pc: null, phone: null },
  remote: { allowControl: true, approveNew: true, phoneLook: 'same' },
  network: { address: 'auto', port: 8650 },
  // Boost: zwei Modi mit eigenen Einstellungen, gemeinsame Ausnahmen ("nie anfassen")
  boost: {
    mode: 'game',
    auto: false,
    hotkey: true,
    games: [],
    exceptions: DEFAULT_EXCEPTIONS,
    // level: wie stark eingeschränkt wird – 'standard' | 'high' | 'extreme' (siehe boost.cjs)
    game: { level: gameLevel(), raiseGame: true, lowerOthers: true, freezeBg: true, freezeList: [], closeList: [], cores: true, power: true, trimRam: true, services: false },
    // quiet = Turbo aus: leiser, aber langsamer – deshalb nur auf Wunsch (Fokus soll volle Leistung behalten)
    focus: { level: 'standard', lowerOthers: true, freezeBg: true, freezeList: [], closeList: [], quiet: false, services: false },
  },
  overlay: { enabled: false, corner: 'tr', metrics: ['cpu', 'gpu', 'ram', 'netDown'], opacity: 0.85, scale: 1, hotkey: true },
  // hogs: Warnung, wenn eine App lange viel CPU frisst
  alerts: { enabled: false, cpuTemp: 90, gpuTemp: 85, ram: 92, hogs: true },
  // gpu: false = SlimManager benutzt die Grafikkarte nicht (die gehört dem Spiel)
  // rate: Aktualisierung in ms, solange man hinschaut · liveInGame: auch beim Zocken flüssig (kostet etwas Leistung)
  app: { closeToTray: false, gpu: false, rate: 1000, liveInGame: false, autostart: false, updateCheck: true },
  devices: [],
  window: {},
};

function isObj(x) {
  return x && typeof x === 'object' && !Array.isArray(x);
}
/** Gespeicherte Werte über die Standardwerte legen (fehlende Felder bleiben Standard). */
function merge(base, over) {
  if (!isObj(over)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    if (isObj(base[k]) && isObj(v)) out[k] = merge(base[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Werte aus Oberfläche/Datei prüfen – kaputte Teile fallen auf Standard zurück. */
function sanitize(d) {
  d.look = cleanLook(d.look, DEFAULTS.look);
  d.overlay = cleanOverlay(d.overlay, DEFAULTS.overlay);
  d.layout = { pc: d.layout?.pc ? cleanLayout(d.layout.pc) : null, phone: d.layout?.phone ? cleanLayout(d.layout.phone) : null };
  const names = (a) => (Array.isArray(a) ? [...new Set(a.filter((x) => typeof x === 'string' && x.trim() && x.length < 120).map((x) => x.trim()))].slice(0, 100) : []);
  const b = d.boost;
  // Alte Einstellungen (Version 1.0-Test) übernehmen
  if (Array.isArray(b.closeList)) {
    if (!b.game.closeList.length) b.game.closeList = b.closeList;
    delete b.closeList;
  }
  if (b.raiseGame !== undefined) b.game.raiseGame = b.raiseGame;
  if (b.lowerOthers !== undefined) b.game.lowerOthers = b.lowerOthers;
  delete b.raiseGame;
  delete b.lowerOthers;
  b.mode = b.mode === 'focus' ? 'focus' : 'game';
  b.games = names(b.games);
  b.exceptions = names(b.exceptions);
  for (const m of ['game', 'focus']) {
    for (const k of ['freezeList', 'closeList']) b[m][k] = names(b[m][k]);
    for (const [k, v] of Object.entries(b[m])) if (k !== 'level' && !Array.isArray(v)) b[m][k] = !!v;
    b[m].level = LEVELS.includes(b[m].level) ? b[m].level : DEFAULTS.boost[m].level; // unbekannt (z. B. "strong" aus einer Testversion) → Standard dieses Systems
    delete b[m].freezeApps;
  }
  for (const k of ['cpuTemp', 'gpuTemp', 'ram']) {
    const n = Number(d.alerts[k]);
    d.alerts[k] = Number.isFinite(n) ? Math.min(110, Math.max(30, Math.round(n))) : DEFAULTS.alerts[k];
  }
  d.app.rate = [250, 500, 1000].includes(Number(d.app.rate)) ? Number(d.app.rate) : 1000;
  d.app.liveInGame = !!d.app.liveInGame;
  d.app.gpu = !!d.app.gpu;
  d.app.updateCheck = d.app.updateCheck !== false;
  const port = Number(d.network.port);
  d.network.port = Number.isInteger(port) && port >= 0 && port <= 65535 ? port : DEFAULTS.network.port;
  return d;
}

/** Ältere Einstellungen anpassen */
function migrate(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  // Version 2: Zähl-Animation kostet am Mac ~10 % CPU → standardmäßig aus (wer will, schaltet sie wieder ein)
  if ((raw.version || 1) < 2 && raw.look) raw.look.anim = false;
  // Version 3: Fokus drosselt die Leistung nicht mehr von selbst (leise wird es durch den ruhigen Hintergrund)
  if ((raw.version || 1) < 3 && raw.boost?.focus) raw.boost.focus.quiet = false;
  raw.version = DEFAULTS.version;
  return raw;
}

class SettingsStore {
  constructor(file) {
    this.file = file;
    this.data = sanitize(merge(DEFAULTS, migrate(readJson(file))));
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch {
      /* nächster Versuch beim nächsten Speichern */
    }
  }
  /** Teil-Update aus der Oberfläche. Geräte-Schlüssel können von dort nicht verändert werden. */
  update(partial) {
    const { devices, ...rest } = partial || {};
    void devices;
    this.data = sanitize(merge(this.data, rest));
    this.save();
    return this.data;
  }
  /** Version für die Oberfläche – ohne geheime Geräte-Schlüssel. */
  public() {
    const { devices, ...rest } = this.data;
    return { ...rest, devices: devices.map(({ key, ...d }) => (void key, d)) };
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

module.exports = { SettingsStore, DEFAULTS, merge, sanitize };
