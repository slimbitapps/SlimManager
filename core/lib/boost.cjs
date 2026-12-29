'use strict';
/**
 * Boost – zwei Modi, je drei Stufen:
 *  🎮 Gaming: Das Spiel bekommt alles. Spiel hoch (Windows: auch höchste Dienstgüte → die schnellen Kerne),
 *            Rest runter/Effizienzmodus, Hintergrund einfrieren, Kerne freihalten, Energieplan Höchstleistung,
 *            RAM der Hintergrund-Programme freigeben, Apps von der Liste schließen.
 *  💼 Fokus:  Arbeiten, leise und ohne Ballast. Deine offenen Apps laufen ganz normal weiter – alles im Hintergrund
 *            wird eingefroren bzw. in den Effizienzmodus geschickt, bei voller Leistung (Turbo aus nur auf Wunsch).
 *
 * Stufen (wie stark eingeschränkt wird):
 *  - standard: nur bekannter Ballast wird eingefroren (Updater, Cloud-Sync, Absturz-Melder …), übriger Hintergrund
 *              kommt in den Effizienzmodus. Ohne Admin-Rechte.
 *  - high:     ALLE Hintergrund-Programme ohne Fenster werden eingefroren (Tray-Apps, Hersteller-Helfer …) – außer sie
 *              gehören zu etwas, das du gerade benutzt (z. B. ein Entwickler-Server aus deinem Terminal) –
 *              plus die üblichen Bremsen unter den Windows-Diensten (Update, Suche, Telemetrie, SysMain …).
 *  - extreme:  Alles, was das System nicht unbedingt braucht: auch verzichtbare Windows-Teile (Widgets, Telefon-Link,
 *              Update-Helfer), fremde Hintergrund-Dienste und beim Zocken auch offene Apps (Browser …).
 *              Mit Admin-Rechten wirkt das am stärksten (Prozesse anderer Benutzer/des Systems).
 *
 * Mac: Dort gibt es ohne Admin-Rechte weder Energieplan noch Kern-Begrenzung oder Dienste. Als Ausgleich pausiert
 * "Hoch" beim Zocken auch die offenen Apps (idleApps). Terminal & Co. bleiben verschont (NEVER_FREEZE).
 *
 * Nie angefasst: System-Kern, SlimManager, Anti-Cheat, Treiber-Helfer (Ton, Touchpad, WLAN, Bluetooth, Tasten),
 * Virenschutz, VPN, Passwort-Manager und alles auf der Ausnahmen-Liste (z. B. Kopfhörer-Software, Discord, OBS).
 * Jede eingeschränkte App lässt sich während des Boosts einzeln freigeben. Beim Beenden wird alles zurückgesetzt –
 * siehe tweaks.cjs.
 */
const { EventEmitter } = require('node:events');
const { isProtected, setPriority, setBackground, killPids } = require('./procs.cjs');

/** Anti-Cheat: niemals anfassen (sonst fliegt man aus dem Spiel) */
const ANTI_CHEAT = /^(easyanticheat.*|eac.*launcher|beservice.*|battleye.*|bedaisy|vgc|vgtray|vanguard.*|faceit.*|esportal.*|gameguard.*|xigncode.*|npggsvc|ricochet.*|anticheat.*|eaanticheat.*|mhyprot.*|zakynthos.*)$/i;
/** Spiele-Launcher: bremsen ja, einfrieren/schließen nein (sonst brechen Overlay, Erfolge, Kopierschutz) */
const LAUNCHER = /^(steam|steamwebhelper|steamservice|gameoverlayui.*|epicgameslauncher|epicwebhelper|epiconlineservices.*|riotclient.*|battle\.net.*|agent|blizzard.*|eadesktop|eabackgroundservice|ealauncher.*|origin.*|upc|ubisoftconnect|uplaywebcore|ubisoftgamelauncher.*|galaxyclient.*|gog.*galaxy.*|xboxpcapp|xboxappservices|gamingservices.*|gamebar.*|robloxplayerlauncher|minecraftlauncher)(\.exe)?$/i;

/**
 * Bekannter Hintergrund-Ballast, der schon in der Stufe "Standard" eingefroren werden darf: Updater, Cloud-Sync,
 * Absturz-Melder, Telemetrie, Hersteller-Helfer.
 */
const BALLAST = /(updat|crashpad|crashhandler|crashreport|telemetry|onedrive|dropbox|googledrivefs|google ?drive|icloud|adobe ?ipc|adobe ?desktop ?service|adobe ?collab|adobenotification|armsvc|acrotray|creative ?cloud|ccxprocess|cclibrary|coresync|cortana|widgets|phoneexperiencehost|yourphone|phonelink|skypebridge|keystone|jusched|jucheck|ituneshelper|lenovo ?vantage|supportassist|armoury ?crate|nvtelemetry|ms-teams.*update|teams.*background|msedge_?updat|edgeupdate|officeclicktorun|officec2rclient|sdxhelper|backgroundtaskhost|searchprotocolhost|wmpnetwk|feedback ?hub|gamebarpresencewriter|photoanalysis|photolibraryd|mediaanalysisd|suggestd|knowledge-agent|parsecd|spotlightknowledge|duetexpertd|amsengagementd|\bgamed\b)/i;

/**
 * Was ohne Fenster läuft, aber trotzdem wichtig ist – wird automatisch nie eingefroren, gebremst oder in den
 * Effizienzmodus geschickt: Ton, Eingabe (Touchpad, Stift, Tastatur-Tasten), Netzwerk, Bluetooth, Grafik-Treiber,
 * Lüfter/Akku/Thunderbolt, Virenschutz, VPN, Passwort-Manager, virtuelle Maschinen.
 */
const ESSENTIAL = /(audio|sound|realtek|rtkaud|rtkngui|nahimic|dolby|waves|maxxaudio|\bdts\b|sonic ?studio|voicemeeter|synaptics|syntp|\belan|etdctrl|touchpad|precision ?touch|wacom|\bpen ?service|tablet|keyboard|hotkey|hkcmd|fnhotkey|atkosd|atkhotkey|asus ?optimization|bluetooth|btstack|wireless|wlan|wi-?fi|killer|intel.*(graphics|gfx|dptf|dynamic tuning|thermal|innovation)|igfx|igcc|\bipf|dptf|thunderbolt|displaylink|\bdock|battery|charg|thermal|fan ?control|cooling|fingerprint|biometric|smartcard|\btpm|bitlocker|defender|security|antivir|virus|avast|\bavg\b|kaspersky|\bavp\b|bitdefender|vsserv|\beset|ekrn|egui|norton|symantec|mcafee|sophos|malwarebytes|mbam|crowdstrike|csfalcon|sentinel|cylance|trend ?micro|f-?secure|webroot|avira|vpn|wireguard|openvpn|tailscale|zerotier|anyconnect|forti|globalprotect|pangps|nordvpn|protonvpn|expressvpn|mullvad|\bwarp|karabiner|bettertouchtool|little ?snitch|1password|bitwarden|keepass|dashlane|lastpass|vmware|virtualbox|vbox|hyper-?v|vmmem|\bwsl|docker|msedgewebview|webview2|nvcontainer|nvdisplay|nvsphelper|nvidia ?share|nvidia ?web ?helper|amdrs|radeon|amdow|atiesrxx|atieclxx|\bslimmanager)/i;

/** Entwickler-Werkzeuge und Kommandozeilen-Programme: nur eingefroren, wenn sie zu nichts Benutztem gehören (Extrem) */
const DEV = /^(node|python\d*|pythonw|java|javaw|dotnet|ruby|php|perl|go|cargo|rustc|rust-analyzer|git|git-remote.*|ssh|ssh-agent|sshd|code|code helper.*|devenv|msbuild|vbcscompiler|servicehub.*|gradle|npm|npx|deno|bun|conhost|openconsole|windowsterminal|wt|cmd|powershell|pwsh|bash|zsh|sh|fish|tmux|qemu.*|postgres|mysqld|mongod|redis-server|nginx|httpd|ollama|lm ?studio|curl|wget|ffmpeg|handbrake.*|7z|winrar|rsync|robocopy)(\.exe)?$/i;
/** Apps, die nie automatisch eingefroren werden (Terminal, System-Werkzeuge – sonst hängt die eigene Arbeit) */
const NEVER_FREEZE = /^(terminal|iterm2?|warp|alacritty|kitty|ghostty|xcode|activity monitor|aktivitätsanzeige|system settings|systemeinstellungen|system preferences|slimmanager|claude)$/i;
/** Eltern-Prozesse, die zeigen: "das hat der Nutzer selbst gestartet" */
const SHELLS = /^(cmd|powershell|pwsh|windowsterminal|openconsole|wt|bash|zsh|fish|tmux|terminal|iterm2|code|devenv|idea64|pycharm64|webstorm64|rider64|clion64|goland64)(\.exe)?$/i;
/**
 * Verzichtbare Windows-Teile (liegen im Windows-Ordner): in der Stufe "Extrem" einfrieren – Widgets, Telefon-Link,
 * Update-Helfer, Telemetrie, und die automatische Wartung (Defragmentieren, Aufräumen, Diagnose, Fehlerberichte),
 * die sonst gern genau beim Arbeiten den Lüfter hochdreht. Startmenü, Suche im Startmenü, Tastatur-Eingabe und
 * SmartScreen bleiben (sonst hängt das Bedienen bzw. der Schutz vor Schadprogrammen).
 */
const EXTRA_WIN = /^(widgets|widgetservice|widgetboard|phoneexperiencehost|yourphone|crossdeviceresume|crossdeviceservice|gamebar|gamebarftserver|gamebarpresencewriter|cortana|copilot|aggregatorhost|compattelrunner|devicecensus|backgroundtaskhost|musnotification|musnotifyicon|usocoreworker|mousocoreworker|tiworker|trustedinstaller|sihclient|wuauclt|dmclient|searchprotocolhost|searchfilterhost|securityhealthsystray|onedrivestandaloneupdater|microsoftedgeupdate|msedgeupdate|feedbackhub|people|hxtsr|hxoutlook|hxcalendarappimm|microsoft\.photos|video\.ui|skypeapp|skypebackgroundhost|defrag|dfrgui|cleanmgr|dismhost|sdiagnhost|msdt|wermgr|werfault|wsqmcons|compkgsrv|mobsync|printisolationhost|splwow64|wpcmon|sppextcomobj|slui)(\.exe)?$/i;

const LEVELS = ['standard', 'high', 'extreme'];
/** Schonfrist für neu gestartete Programme, bevor sie automatisch eingeschränkt werden */
const GRACE_MS = 30_000;
const levelNo = (l) => Math.max(0, LEVELS.indexOf(l));

// ------------------------------------------------------------------ Windows-Dienste je Stufe
/** Standard (nur mit dem Schalter "Windows-Update & Co. pausieren") */
const SVC_BASE = ['wuauserv', 'UsoSvc', 'BITS', 'DoSvc', 'WSearch'];
/** Hoch: die üblichen Bremsen und Lüfter-Treiber im Hintergrund */
const SVC_HIGH = [
  ...SVC_BASE, 'SysMain', 'DiagTrack', 'dmwappushservice', 'MapsBroker', 'WerSvc', 'PcaSvc', 'TrkWks', 'lfsvc', 'RetailDemo', 'wisvc', 'InstallService', 'WaaSMedicSvc',
  'edgeupdate', 'edgeupdatem', 'MicrosoftEdgeElevationService', 'gupdate', 'gupdatem', 'GoogleUpdaterService', 'GoogleUpdaterInternalService', 'GoogleChromeElevationService',
  'MozillaMaintenance', 'AdobeARMservice', 'AdobeUpdateService', 'NvTelemetryContainer', 'WMPNetworkSvc',
];
/** Nur im Fokus (beim Zocken brauchen Xbox-/Store-Spiele sie) */
const SVC_FOCUS = ['XblAuthManager', 'XblGameSave', 'XboxNetApiSvc', 'XboxGipSvc', 'GamingServices', 'GamingServicesNet', 'BcastDVRUserService'];
/** Extrem: alles Verzichtbare (Drucken, Benachrichtigungen, Geräte-Sync, Diagnose …) – fremde Dienste kommen dazu */
const SVC_EXTREME = [
  // Nicht dabei (sonst hängt etwas): Netzwerk (IP-Hilfe, Datennutzung, NetBIOS, Netzwerk-Diagnose), Benachrichtigungen
  // und Geräte-Plattform (Startmenü/Info-Center), E-Mail-/Kalender-Sync, Medientasten, Kamera, Bildschirmtastatur, Anmeldung
  'Spooler', 'PrintNotify', 'PrintWorkflowUserSvc', 'McpManagementService', 'Fax', 'stisvc', 'WiaRpc', 'TapiSrv',
  'MessagingService', 'PimIndexMaintenanceSvc', 'PhoneSvc', 'SSDPSrv', 'upnphost', 'AarSvc', 'whesvc', 'WpcMonSvc', 'Wecsvc', 'AJRouter', 'ALG', 'PeerDistSvc',
  'diagsvc', 'diagnosticshub.standardcollector.service', 'SEMgrSvc', 'RemoteRegistry', 'WalletService', 'wercplsupport',
  'TroubleshootingSvc', 'SharedRealitySvc', 'MixedRealityOpenXRSvc', 'perceptionsimulation', 'spectrum',
];
/** Diese Dienste gehören zum Spielen – beim Zocken nie anhalten */
const GAME_SVC = /(steam|epic|riot|vanguard|\bvgc|battleye|beservice|easyanticheat|faceit|\bea ?app|origin|ubisoft|uplay|gog|battle\.net|blizzard|xbox|xbl|gamingservices|nvdisplay|nvcontainer|nvidia|\bamd|radeon|rtss|afterburner|razer|logitech|corsair|steelseries|discord)/i;

/** Standard-Ausnahmen: Programme, die man beim Zocken/Arbeiten typischerweise nebenbei braucht */
const DEFAULT_EXCEPTIONS = [
  'Discord', 'Spotify', 'OBS', 'Streamlabs', 'TeamSpeak', 'Mumble', 'NVIDIA Broadcast', 'Logitech G HUB', 'Razer', 'SteelSeries',
  'Corsair iCUE', 'HyperX NGENUITY', 'Voicemeeter', 'Elgato', 'MSI Afterburner', 'RTSS', 'Wallpaper Engine',
];
/** Weitere Schreibweisen (Programm-Datei heißt oft anders als das Produkt) */
const ALIASES = {
  logitechghub: ['lghub', 'logitechg'],
  corsairicue: ['icue'],
  hyperxngenuity: ['ngenuity'],
  elgato: ['wavelink', 'streamdeck', 'camerahub', 'elgato'],
  msiafterburner: ['afterburner'],
  rtss: ['rtss', 'rivatuner', 'encoderserver'],
  nvidiabroadcast: ['nvidiabroadcast', 'nvbroadcast'],
  obs: ['obs64', 'obs32', 'obs'],
  steelseries: ['steelseries', 'sonar'],
  razer: ['razer', 'rzsdk', 'rzchroma'],
  wallpaperengine: ['wallpaper32', 'wallpaper64', 'wallpaperengine'],
};

const norm = (s) => String(s || '').toLowerCase().replace(/\.exe$/, '').replace(/[^a-z0-9]/g, '');

/** Passt ein Listen-Eintrag (z. B. "Logitech G HUB") zu einem Prozess (App-Name oder Datei)? */
function matches(entry, p) {
  const e = norm(entry);
  if (e.length < 2) return false;
  const keys = [e, ...(ALIASES[e] || [])];
  const targets = [norm(p.app), norm(p.name)];
  return keys.some((k) => targets.some((t) => t === k || (k.length >= 3 && t.includes(k))));
}
const inList = (list, p) => (list || []).some((e) => matches(e, p));

/**
 * Plan berechnen (ohne etwas zu verändern – gut testbar).
 * @param {ReturnType<import('./procs.cjs').normalize>} procs
 * @param {{mode?: 'game'|'focus', targetApp?: string, cfg?: any, exceptions?: string[], anyPrio?: boolean, idleApps?: boolean, young?: Set<number>|null}} opts
 *   cfg.level = 'standard' | 'high' | 'extreme' · idleApps = "Hoch" pausiert beim Zocken auch offene Apps (Mac)
 */
function planBoost(procs, { mode = 'game', targetApp = '', cfg = {}, exceptions = [], anyPrio = false, idleApps = false, young = null } = {}) {
  const target = String(targetApp || '').toLowerCase();
  const lvl = levelNo(cfg.level);
  const plan = { level: LEVELS[lvl], raise: [], hiqos: [], lower: [], freeze: [], eco: [], kill: [], cores: [], trim: [], kept: [] };
  // Art einer ganzen App: "Hintergrund" nur, wenn ALLE ihre Prozesse Hintergrund sind (sonst würde z. B. ein Browser-Helfer eingefroren)
  const RANK = { game: 3, app: 2, background: 1 };
  const appKind = new Map();
  for (const p of procs) {
    if (!RANK[p.kind]) continue;
    const k = appKind.get(p.app);
    if (!k || RANK[p.kind] > RANK[k]) appKind.set(p.app, p.kind);
  }
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const text = (p) => `${p.name} ${p.app}`;
  // Extrem beim Zocken: alles außer dem Spiel pausiert, auch offene Apps. Was an ihnen hängt (Downloads, Kommandozeile),
  // pausiert mit – nur was zum Spiel oder zu etwas gehört, das weiterläuft (Launcher, Ausnahmen, Treiber), bleibt.
  const allOut = mode === 'game' && lvl >= 2;
  const keepsRunning = (p) => p.kind === 'game' || p.kind === 'self' || ANTI_CHEAT.test(p.name) || LAUNCHER.test(p.name) || ESSENTIAL.test(text(p)) || inList(exceptions, p);
  const inUseBy = (p) => p.kind === 'app' || p.kind === 'game' || p.kind === 'self' || p.win === true || SHELLS.test(p.name);
  /** Gehört der Prozess zu etwas, das gerade benutzt wird (gestartet von einer App mit Fenster, einem Terminal, dem Spiel)? */
  const used = (p) => {
    let cur = p;
    for (let i = 0; i < 12 && cur && cur.ppid; i++) {
      const par = byPid.get(cur.ppid);
      if (!par || par.pid === cur.pid) return false;
      if (allOut ? keepsRunning(par) : inUseBy(par)) return true;
      cur = par;
    }
    return false;
  };
  for (const p of procs) {
    const isTarget = target && p.app.toLowerCase() === target;
    if (isTarget) {
      if (mode === 'game' && !isProtected(p)) {
        if (cfg.raiseGame !== false) plan.raise.push(p.pid);
        plan.hiqos.push(p.pid);
      }
      continue;
    }
    if (p.kind === 'self' || p.pid <= 4 || ANTI_CHEAT.test(p.name)) continue;
    // Windows-Dienste und Treiber (Sitzung 0) nie anfassen – sie werden höchstens sauber als Dienst angehalten.
    // Sie einzufrieren kann Windows beim Auftauen zum Absturz bringen.
    if (p.session === 0) continue;
    if (inList(exceptions, p)) {
      plan.kept.push(p.pid);
      continue;
    }
    if (p.kind === 'system') {
      // Extrem: verzichtbare Windows-Teile (Widgets, Telefon-Link, Update-Helfer …) einfrieren
      if (lvl >= 2 && cfg.freezeBg && EXTRA_WIN.test(p.name) && !(mode === 'game' && /^gamebar/i.test(p.name))) plan.freeze.push(p.pid);
      continue;
    }
    const launcher = LAUNCHER.test(p.name);
    if (!launcher && inList(cfg.closeList, p)) {
      plan.kill.push(p.pid);
      continue;
    }
    // Andere Spiele: beim Zocken nur bremsen (könnte ein zweiter Prozess des Spiels sein), im Fokus nicht anfassen
    if (p.kind !== 'app' && p.kind !== 'background') continue;
    const appBg = appKind.get(p.app) === 'background';
    const essential = ESSENTIAL.test(text(p));
    const ballast = BALLAST.test(text(p));
    const dev = DEV.test(p.name);
    const inUse = used(p);
    // Gerade erst gestartet: noch kein Fenster, aber vielleicht gleich – erst nach der Schonfrist automatisch einschränken
    const fresh = !!young?.has(p.pid);
    // Launcher: im Fokus ab "Hoch" einfrieren, wenn sie nur im Hintergrund laufen – beim Zocken nie
    const launcherOk = !launcher || (mode === 'focus' && lvl >= 1 && appBg);

    // Einfrieren: eigene Liste immer, automatisch je nach Stufe
    let auto = false;
    if (cfg.freezeBg && launcherOk && !essential && !NEVER_FREEZE.test(p.app) && (!fresh || ballast)) {
      if (appBg) auto = lvl === 0 ? ballast : lvl === 1 ? ballast || (!dev && !inUse) : ballast || !inUse;
      else auto = allOut || (mode === 'game' && lvl === 1 && idleApps); // auch offene Apps (Browser …) pausieren
    }
    const freeze = launcherOk && (inList(cfg.freezeList, p) || auto);
    if (freeze) plan.freeze.push(p.pid);

    // Bremsen / Effizienzmodus. Fokus: deine Apps (mit Fenster) und was zu ihnen gehört bleiben schnell.
    const quietBg = appBg && !essential && !fresh && (ballast || (!inUse && !dev));
    if (!freeze) {
      const mayLower = mode === 'game' ? !essential || !appBg : appBg && !essential && !fresh && (ballast || (lvl >= 1 && !dev && !inUse));
      if (cfg.lowerOthers !== false && mayLower && (anyPrio || p.prio === 'normal')) plan.lower.push(p.pid);
      // Effizienzmodus (Windows): Fokus = Hintergrund; Gaming = Hintergrund, ab "Hoch" auch offene Apps
      const mayEco = mode === 'game' ? !fresh && (appBg ? !essential : lvl >= 1) : quietBg;
      if (cfg.lowerOthers !== false && mayEco) plan.eco.push(p.pid);
    }
    if (mode === 'game' && cfg.cores && !freeze) plan.cores.push(p.pid);
    if ((mode === 'game' && cfg.trimRam) || (lvl >= 1 && freeze)) plan.trim.push(p.pid);
  }
  return plan;
}

/**
 * Welche Windows-Dienste sollen angehalten werden?
 * @param {{name:string, display?:string, path?:string}[]} running  laufende Dienste (vom Helfer) – leer = feste Liste
 * @param {{mode?: string, level?: string, services?: boolean, exceptions?: string[]}} o
 */
function planServices(running, { mode = 'game', level = 'standard', services = false, exceptions = [] } = {}) {
  const lvl = levelNo(level);
  if (lvl === 0) return services ? [...SVC_BASE] : [];
  const names = [...SVC_HIGH, ...(mode === 'focus' ? SVC_FOCUS : []), ...(lvl >= 2 ? SVC_EXTREME : [])];
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  if (!running || !running.length) return names;
  const out = [];
  for (const s of running) {
    const name = String(s.name || '');
    if (!name) continue;
    // Benutzer-Dienste heißen z. B. "CDPUserSvc_1a2b3c" → Grundname vergleichen
    const base = name.replace(/_[0-9a-f]{4,}$/i, '').toLowerCase();
    const text = `${name} ${s.display || ''} ${s.path || ''}`;
    const listed = wanted.has(name.toLowerCase()) || wanted.has(base);
    // Extrem: auch fremde Dienste (nicht aus dem Windows-Ordner) – außer Wichtigem
    const file = String(s.path || '').replace(/^"/, '');
    const third = lvl >= 2 && !!file && !/^[a-z]:\\windows\\/i.test(file);
    if (!listed && !third) continue;
    if (third && !listed && (ESSENTIAL.test(text) || /(driver|drv|hdcp|management engine|\blms\b|storage|\brst\b|optane|raid|nvme|print)/i.test(text))) continue;
    if (mode === 'game' && GAME_SVC.test(text)) continue;
    if (ANTI_CHEAT.test(name) || /slimmanager/i.test(text)) continue;
    const exe = file.split(/\.exe/i)[0].split('\\').pop() || '';
    if (inList(exceptions, { app: s.display || name, name }) || (exe && inList(exceptions, { app: exe, name: exe }))) continue;
    out.push(name);
  }
  return out;
}

/** Wie wichtig eine Maßnahme für die Liste ist (stärkste zuerst) */
const ACT_ORDER = ['closed', 'frozen', 'eco', 'lowered', 'cores', 'trimmed'];

class Boost extends EventEmitter {
  /**
   * @param {{setter?: Function, killer?: Function, background?: Function|null, tweaks?: any}} [deps] im Test austauschbar
   *   tweaks = Einfrieren/Effizienzmodus/Kerne/Energieplan/Dienste (tweaks.cjs)
   */
  constructor({ setter, killer, background = process.platform === 'darwin' ? setBackground : null, tweaks = null } = {}) {
    super();
    this.setter = setter;
    this.killer = killer;
    this.background = background; // Mac: (pid, on) => {ok}
    this.tweaks = tweaks;
    this.session = null;
    this.busy = Promise.resolve();
  }

  get active() {
    return !!this.session;
  }

  /** Nacheinander ausführen (Start/Stopp dürfen sich nicht überholen) */
  queue(fn) {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => {});
    return run;
  }

  /** Maßnahme für die Liste "Eingeschränkt" merken */
  note(pid, act) {
    const s = this.session;
    const p = s?.byPid.get(pid);
    if (!p) return;
    const key = String(p.app || p.name).toLowerCase();
    let a = s.affected.get(key);
    if (!a) {
      a = { app: p.app || p.name, path: p.path || '', kind: p.kind, acts: new Set(), pids: new Set() };
      s.affected.set(key, a);
    }
    a.acts.add(act);
    a.pids.add(pid);
  }

  /**
   * Boost starten (vorherigen vorher sauber beenden).
   * @param {any[]} procs normalisierte Prozessliste
   * @param {{mode?: 'game'|'focus', targetApp?: string, cfg?: any, exceptions?: string[], auto?: boolean}} opts
   */
  start(procs, opts) {
    return this.queue(async () => {
      if (this.session) await this.doStop(false);
      const mode = opts.mode === 'focus' ? 'focus' : 'game';
      const cfg = opts.cfg || {};
      const plan = planBoost(procs, { ...opts, mode, cfg, anyPrio: !!this.background, idleApps: !!this.background });
      const lvl = levelNo(plan.level);
      const changed = new Map();
      const result = {
        level: plan.level, raised: 0, lowered: 0, closed: 0, frozen: 0, eco: 0, cores: 0, trimmed: 0, kept: plan.kept.length, power: null, services: null, serviceNames: [], raiseError: null, denied: 0, deniedApps: [], admin: null, extras: [],
      };
      const byPid = new Map(procs.map((p) => [p.pid, p]));
      const session = {
        mode, level: plan.level, app: opts.targetApp || '', startedAt: Date.now(), changed, frozen: [], thawed: new Set(), eco: [], cores: [], auto: !!opts.auto, result, cfg, exceptions: [...(opts.exceptions || [])], byPid, affected: new Map(), young: new Map(),
        seen: new Set(procs.map((p) => p.pid)), stats: { n: 0, cpu: 0, gpu: 0, gpuN: 0, maxCpuTemp: null, maxGpuTemp: null },
      };
      this.session = session;
      const tw = this.tweaks;

      // 1. Spiel hoch (Priorität + höchste Dienstgüte)
      for (const pid of plan.raise) {
        const r = setPriority(pid, 'high', this.setter);
        if (r.ok) {
          changed.set(pid, byPid.get(pid)?.prio || 'normal');
          result.raised++;
        } else result.raiseError = r.error;
      }
      if (tw?.highQos && plan.hiqos.length) session.eco.push(...(await tw.highQos(plan.hiqos)));
      // 2. Effizienzmodus (Windows) – wer drin ist, braucht nicht zusätzlich gebremst zu werden
      const ecoDone = new Set(tw?.eco && plan.eco.length ? await tw.eco(plan.eco) : []);
      for (const pid of ecoDone) {
        session.eco.push(pid);
        this.note(pid, 'eco');
      }
      result.eco = ecoDone.size;
      for (const pid of plan.lower) {
        if (ecoDone.has(pid)) continue;
        if (this.lowerOne(pid, byPid.get(pid)?.prio)) {
          result.lowered++;
          this.note(pid, 'lowered');
        }
      }
      // 3. Schließen
      if (plan.kill.length) {
        result.closed = killPids(plan.kill, this.killer).ok;
        plan.kill.forEach((pid) => this.note(pid, 'closed'));
      }
      // 4. Einfrieren, Kerne, RAM
      if (tw) {
        session.frozen = await tw.freeze(plan.freeze);
        session.frozen.forEach((pid) => this.note(pid, 'frozen'));
        result.frozen = session.frozen.length;
        this.noteDenied(tw.lastFailed);
        if (plan.cores.length) {
          session.cores = await tw.limitCores(plan.cores);
          result.cores = session.cores.length;
          session.cores.forEach((pid) => this.note(pid, 'cores'));
        }
        const ok = new Set(session.frozen);
        const trim = plan.trim.filter((pid) => (mode === 'game' && cfg.trimRam) || ok.has(pid));
        if (trim.length) result.trimmed = await tw.trim(trim);
        // 5. Energieplan
        if (mode === 'game' && cfg.power) result.power = await tw.power('high', { level: lvl });
        if (mode === 'focus' && cfg.quiet) result.power = await tw.power('quiet');
        result.admin = (await tw.isAdmin?.()) ?? null;
        // Spiel-Extras: Hintergrund-Aufnahme aus (ab Hoch), Arbeitsspeicher-Cache leeren (Extrem, mit Admin-Rechten)
        if (mode === 'game' && lvl >= 1 && tw.gameCaptureOff && (await tw.gameCaptureOff())) result.extras.push('capture');
        if (mode === 'game' && lvl >= 2 && result.admin && tw.purgeStandby && (await tw.purgeStandby())) result.extras.push('standby');
      }
      this.emit('change', this.state());
      // 6. Dienste (fragt nach Admin-Rechten – nicht auf die Antwort warten). Ab "Hoch" gehören sie zur Stufe.
      const caps = tw?.caps?.() || { services: true };
      if (tw && caps.services && (cfg.services || lvl >= 1)) {
        result.services = 'asking';
        (async () => {
          const running = lvl >= 2 && tw.listServices ? await tw.listServices() : [];
          const names = planServices(running, { mode, level: plan.level, services: true, exceptions: session.exceptions });
          const r = await tw.pauseServices(names);
          if (this.session !== session) return tw.resumeServices();
          result.services = r.ok ? r.stopped ?? 'ok' : r.error;
          const display = new Map(running.map((x) => [x.name, x.display || x.name]));
          result.serviceNames = (r.names || []).map((n) => display.get(n) || n);
          this.emit('change', this.state());
        })().catch(() => {
          result.services = 'failed';
          this.emit('change', this.state());
        });
      }
      return this.state();
    });
  }

  /** Programme, die sich nicht einfrieren ließen (meist: fehlende Admin-Rechte) */
  noteDenied(pids) {
    const s = this.session;
    if (!s || !pids?.length) return;
    const names = new Set(s.result.deniedApps);
    for (const pid of pids) {
      const p = s.byPid.get(pid);
      if (p) names.add(p.app || p.name);
    }
    s.result.deniedApps = [...names].slice(0, 30);
    s.result.denied = names.size;
  }

  lowerOne(pid, prio = 'normal') {
    const s = this.session;
    if (this.background) {
      if (this.background(pid, true).ok) {
        s.changed.set(pid, 'bg');
        this.tweaks?.noteBackground?.(pid, true);
        return true;
      }
      return false;
    }
    if (setPriority(pid, 'below', this.setter).ok) {
      s.changed.set(pid, prio || 'normal');
      return true;
    }
    return false;
  }

  /**
   * Neue Prozesse: Teile des Spiels hochstufen, neu gestartete Hintergrund-Programme (z. B. Updater) mitbehandeln.
   * Frisch gestartete Programme bekommen eine Schonfrist (ihr Fenster erscheint oft erst nach ein paar Sekunden –
   * vorher sähen sie wie Hintergrund aus). Startest du eine eingefrorene App selbst, wird sie freigegeben.
   */
  follow(procs, now = Date.now()) {
    const s = this.session;
    if (!s) return;
    const fresh = procs.filter((p) => !s.seen.has(p.pid));
    for (const p of fresh) {
      s.seen.add(p.pid);
      s.young.set(p.pid, now);
    }
    for (const p of procs) if (s.byPid.has(p.pid) || s.young.has(p.pid)) s.byPid.set(p.pid, p); // Fenster kann inzwischen da sein
    const alive = new Set(procs.map((p) => p.pid));
    const matured = [];
    for (const [pid, t] of s.young) {
      if (!alive.has(pid)) s.young.delete(pid);
      else if (now - t >= GRACE_MS) {
        s.young.delete(pid);
        matured.push(pid);
      }
    }
    // Selbst gestartet (Fenster, Startmenü/Taskleiste, Terminal, App-Paket am Mac) und die App ist eingefroren → freigeben,
    // sonst wartet der Start auf den eingefrorenen Teil und hängt
    const byPid = new Map(procs.map((p) => [p.pid, p]));
    const release = new Set();
    for (const p of fresh) {
      const a = s.affected.get(String(p.app || p.name).toLowerCase());
      if (!a || !a.acts.has('frozen')) continue;
      const par = byPid.get(p.ppid);
      if (p.kind === 'app' || p.win === true || !p.ppid || (par && (/^explorer(\.exe)?$/i.test(par.name) || SHELLS.test(par.name)))) release.add(a.app);
    }
    for (const app of release) this.release(app);
    const consider = new Set([...fresh.map((p) => p.pid), ...matured]);
    if (!consider.size) return;
    const releasedApp = (pid) => release.has(byPid.get(pid)?.app);
    const full = planBoost(procs, { mode: s.mode, targetApp: s.app, cfg: { ...s.cfg, closeList: [] }, exceptions: [...s.exceptions, ...release], anyPrio: !!this.background, idleApps: !!this.background, young: new Set(s.young.keys()) });
    const only = (list) => list.filter((pid) => consider.has(pid) && !releasedApp(pid));
    // Schon Eingefrorenes nicht noch einmal einfrieren (Windows zählt mit – einmal auftauen würde dann nicht reichen),
    // von Hand Aufgetautes bleibt aufgetaut
    const frozen = new Set(s.frozen);
    const plan = { raise: only(full.raise), hiqos: only(full.hiqos), lower: only(full.lower), freeze: only(full.freeze).filter((pid) => !frozen.has(pid) && !s.thawed.has(pid)), eco: only(full.eco) };
    for (const pid of plan.raise) if (setPriority(pid, 'high', this.setter).ok) s.changed.set(pid, 'normal');
    const tw = this.tweaks;
    const needsTweaks = tw && (plan.freeze.length || plan.eco.length || plan.hiqos.length);
    if (!needsTweaks) {
      for (const pid of plan.lower) if (this.lowerOne(pid, 'normal')) this.note(pid, 'lowered');
      return;
    }
    this.queue(async () => {
      if (this.session !== s) return;
      if (tw.highQos && plan.hiqos.length) s.eco.push(...(await tw.highQos(plan.hiqos)));
      const eco = new Set(tw.eco && plan.eco.length ? await tw.eco(plan.eco) : []);
      for (const pid of eco) {
        s.eco.push(pid);
        this.note(pid, 'eco');
      }
      s.result.eco += eco.size;
      for (const pid of plan.lower) if (!eco.has(pid) && this.lowerOne(pid, 'normal')) this.note(pid, 'lowered');
      if (plan.freeze.length) {
        const f = await tw.freeze(plan.freeze);
        s.frozen.push(...f);
        f.forEach((pid) => this.note(pid, 'frozen'));
        s.result.frozen += f.length;
        this.noteDenied(tw.lastFailed);
      }
      this.emit('change', this.state());
    });
  }

  /**
   * Eine eingeschränkte App wieder freigeben (auftauen, Effizienzmodus/Bremse/Kerne zurück).
   * Sie bleibt bis zum Ende des Boosts in Ruhe (auch neue Prozesse von ihr).
   */
  release(appName) {
    return this.queue(async () => {
      const s = this.session;
      if (!s) return false;
      const key = String(appName || '').toLowerCase();
      const a = s.affected.get(key);
      if (!a) return false;
      s.affected.delete(key);
      s.exceptions.push(a.app);
      const set = a.pids;
      const tw = this.tweaks;
      if (tw) {
        const fz = s.frozen.filter((p) => set.has(p));
        if (fz.length) await tw.unfreeze(fz);
        s.frozen = s.frozen.filter((p) => !set.has(p));
        const ec = s.eco.filter((p) => set.has(p));
        if (ec.length) await tw.uneco?.(ec);
        s.eco = s.eco.filter((p) => !set.has(p));
        const co = s.cores.filter((p) => set.has(p));
        if (co.length) await tw.restoreCores(co);
        s.cores = s.cores.filter((p) => !set.has(p));
      }
      for (const pid of set) {
        const level = s.changed.get(pid);
        if (level === undefined) continue;
        s.changed.delete(pid);
        if (level === 'bg') {
          this.background?.(pid, false);
          tw?.noteBackground?.(pid, false);
        } else setPriority(pid, level, this.setter);
      }
      s.result.frozen = s.frozen.length;
      this.emit('change', this.state());
      return true;
    });
  }

  /** Welche Prozesse sind gerade durch den Boost eingefroren? */
  frozenPids() {
    return new Set(this.session?.frozen || []);
  }

  /**
   * Einzelne Prozesse wieder auftauen, ohne den Boost zu beenden (Prozessliste, Profi-Ansicht).
   * Sie bleiben aufgetaut. Eine ganze App gibt release() frei.
   * @returns {Promise<number>} Anzahl aufgetauter Prozesse
   */
  unfreezePids(pids) {
    return this.queue(async () => {
      const s = this.session;
      if (!s || !this.tweaks) return 0;
      const mine = new Set(s.frozen);
      const list = [...new Set(pids)].filter((p) => mine.has(p));
      if (!list.length) return 0;
      await this.tweaks.unfreeze(list);
      const gone = new Set(list);
      s.frozen = s.frozen.filter((p) => !gone.has(p));
      s.result.frozen = s.frozen.length;
      list.forEach((p) => s.thawed.add(p));
      // Liste "Eingeschränkt" nachführen: Ist von der App nichts mehr eingefroren, verschwindet sie bzw. diese Maßnahme
      const still = new Set(s.frozen);
      for (const [key, a] of s.affected) {
        if (!list.some((p) => a.pids.has(p)) || [...a.pids].some((p) => still.has(p))) continue;
        a.acts.delete('frozen');
        if (!a.acts.size) s.affected.delete(key);
      }
      this.emit('change', this.state());
      return list.length;
    });
  }

  /** Messwerte während des Boosts mitschreiben (für die Zusammenfassung). */
  record(snap) {
    const s = this.session?.stats;
    if (!s || !snap) return;
    if (snap.cpu !== null) {
      s.n++;
      s.cpu += snap.cpu;
    }
    if (snap.gpu !== null) {
      s.gpuN++;
      s.gpu += snap.gpu;
    }
    if (snap.cpuTemp !== null) s.maxCpuTemp = Math.max(s.maxCpuTemp ?? 0, snap.cpuTemp);
    if (snap.gpuTemp !== null) s.maxGpuTemp = Math.max(s.maxGpuTemp ?? 0, snap.gpuTemp);
  }

  /** Wirkung festhalten (vorher/nachher, von main.cjs gemessen) */
  setEffect(effect) {
    if (!this.session) return;
    this.session.result.effect = effect;
    this.emit('change', this.state());
  }

  /** Boost beenden und alles zurücksetzen. Gibt die Zusammenfassung zurück. */
  stop() {
    return this.queue(() => this.doStop(true));
  }

  async doStop(emitSummary) {
    const s = this.session;
    if (!s) return null;
    this.session = null;
    // Reihenfolge: erst auftauen (in kleinen Gruppen, damit nicht alles gleichzeitig loslegt), dann Prioritäten,
    // Kerne und Energieplan – und die Windows-Dienste ganz zum Schluss, wenn alles andere wieder normal läuft
    if (this.tweaks) {
      for (let i = 0; i < s.frozen.length; i += 8) {
        await this.tweaks.unfreeze(s.frozen.slice(i, i + 8));
        if (i + 8 < s.frozen.length) await new Promise((r) => setTimeout(r, 60));
      }
      if (s.eco.length) await this.tweaks.uneco?.(s.eco);
      await this.tweaks.restoreCores(s.cores);
    }
    // beendete Prozesse: egal
    for (const [pid, level] of s.changed) {
      if (level === 'bg') {
        this.background?.(pid, false);
        this.tweaks?.noteBackground?.(pid, false);
      } else setPriority(pid, level, this.setter);
    }
    if (this.tweaks) {
      await this.tweaks.restorePower();
      this.tweaks.resumeServices();
    }
    this.tweaks?.idle?.();
    const summary = {
      mode: s.mode,
      level: s.level,
      app: s.app,
      durationMs: Date.now() - s.startedAt,
      avgCpu: s.stats.n ? Math.round(s.stats.cpu / s.stats.n) : null,
      avgGpu: s.stats.gpuN ? Math.round(s.stats.gpu / s.stats.gpuN) : null,
      maxCpuTemp: s.stats.maxCpuTemp,
      maxGpuTemp: s.stats.maxGpuTemp,
      frozen: s.result.frozen,
      closed: s.result.closed,
      effect: s.result.effect || null,
      auto: s.auto,
    };
    this.emit('change', this.state());
    if (emitSummary) this.emit('summary', summary);
    return summary;
  }

  state() {
    const s = this.session;
    if (!s) return { active: false };
    const rank = (a) => Math.min(...[...a.acts].map((x) => ACT_ORDER.indexOf(x)));
    const list = [...s.affected.values()]
      .map((a) => ({ app: a.app, path: a.path, kind: a.kind, acts: ACT_ORDER.filter((x) => a.acts.has(x)), n: a.pids.size }))
      .sort((x, y) => rank(x) - rank(y) || x.app.localeCompare(y.app))
      .slice(0, 300);
    return { active: true, mode: s.mode, app: s.app, startedAt: s.startedAt, auto: s.auto, ...s.result, list, changed: s.changed.size };
  }
}

/** Läuft ein Spiel? Gibt den App-Namen des "größten" laufenden Spiels zurück (oder null). */
function detectGame(groups) {
  const games = groups.filter((g) => g.kind === 'game').sort((a, b) => b.mem - a.mem);
  return games[0] ? games[0].name : null;
}

module.exports = { Boost, planBoost, planServices, detectGame, matches, DEFAULT_EXCEPTIONS, ANTI_CHEAT, LAUNCHER, BALLAST, ESSENTIAL, EXTRA_WIN, NEVER_FREEZE, LEVELS, SVC_BASE, SVC_HIGH, SVC_EXTREME };
