'use strict';
// Logik-Tests: Einstellungen, Layouts, Prozesse, Prioritäten, Game Boost, Messwerte.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore, DEFAULTS } = require('../core/lib/settings.cjs');
const { cleanLayout, cleanLook, cleanOverlay } = require('../core/lib/layout.cjs');
const procs = require('../core/lib/procs.cjs');
const { Boost, planBoost, detectGame } = require('../core/lib/boost.cjs');
const { Ring, rate, parseIoreg, parseSmi, cleanDisks, Monitor } = require('../core/lib/monitor.cjs');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slimmanager-')), 'settings.json');

// ------------------------------------------------------------------ Einstellungen
test('Einstellungen: Standardwerte, Speichern, kaputte Datei', () => {
  const f = tmp();
  const s = new SettingsStore(f);
  assert.equal(s.data.look.skin, 'neon');
  s.update({ look: { skin: 'classic' }, boost: { auto: true } });
  const again = new SettingsStore(f);
  assert.equal(again.data.look.skin, 'classic');
  assert.equal(again.data.boost.auto, true);
  assert.equal(again.data.boost.game.lowerOthers, true, 'fehlende Werte bleiben Standard');
  assert.ok(again.data.boost.exceptions.includes('Discord'), 'Standard-Ausnahmen');
  fs.writeFileSync(f, '{kaputt');
  assert.equal(new SettingsStore(f).data.look.skin, DEFAULTS.look.skin);
});

test('Einstellungen: Geräte-Schlüssel nie an die Oberfläche, nicht von dort änderbar', () => {
  const s = new SettingsStore(tmp());
  s.data.devices = [{ id: 'phone-12345678', name: 'A', key: 'GEHEIM', added: 1 }];
  assert.ok(!JSON.stringify(s.public()).includes('GEHEIM'));
  s.update({ devices: [] });
  assert.equal(s.data.devices.length, 1);
});

test('Einstellungen: alte Boost-Einstellungen werden übernommen', () => {
  const f = tmp();
  fs.writeFileSync(f, JSON.stringify({ boost: { closeList: ['Chrome'], raiseGame: false, lowerOthers: false } }));
  const b = new SettingsStore(f).data.boost;
  assert.deepEqual(b.game.closeList, ['Chrome']);
  assert.equal(b.game.raiseGame, false);
  assert.equal(b.game.lowerOthers, false);
  assert.equal(b.closeList, undefined);
});

test('Einstellungen: unsinnige Werte werden korrigiert', () => {
  const s = new SettingsStore(tmp());
  s.update({ look: { skin: 'hacker', dim: 5, radius: -3, accent: 'red' }, alerts: { cpuTemp: 999 }, network: { port: 99999 }, boost: { game: { closeList: ['a', 'a', 3, 'b', ' '] }, mode: 'turbo' } });
  assert.equal(s.data.look.skin, 'neon');
  assert.equal(s.data.look.dim, 0.9);
  assert.equal(s.data.look.radius, 0);
  assert.equal(s.data.look.accent, '');
  assert.equal(s.data.alerts.cpuTemp, 110);
  assert.equal(s.data.network.port, DEFAULTS.network.port);
  assert.deepEqual(s.data.boost.game.closeList, ['a', 'b']);
  assert.equal(s.data.boost.mode, 'game');
});

// ------------------------------------------------------------------ Layout
test('Layout: Unbekanntes fliegt raus, IDs eindeutig, Texte gesäubert', () => {
  const l = cleanLayout([
    { id: 'a', type: 'metric', metric: 'cpu', style: 'ring', size: 'm' },
    { id: 'a', type: 'metric', metric: 'quatsch', style: 'xx', size: 'zz' },
    { id: 'b', type: 'virus' },
    null,
    { id: 'c', type: 'text', text: '<script>alert(1)</script>Hallo', color: '#ff00ff' },
    { id: 'd', type: 'procs', count: 999 },
  ]);
  assert.equal(l.length, 4);
  assert.equal(new Set(l.map((w) => w.id)).size, 4);
  assert.deepEqual([l[1].metric, l[1].style, l[1].size], ['cpu', 'ring', 's']);
  assert.ok(!l[2].text.includes('<'));
  assert.equal(l[2].color, '#ff00ff');
  assert.equal(l[3].count, 15);
  assert.equal(cleanLayout('nein'), null);
  assert.equal(cleanLayout(Array(100).fill({ type: 'clock' })).length, 40);
});

test('Aussehen & Mini-Anzeige werden geprüft', () => {
  const l = cleanLook({ skin: 'terminal', bg: 'image', cardAlpha: 0, font: 'comic' }, DEFAULTS.look);
  assert.equal(l.skin, 'terminal');
  assert.equal(l.cardAlpha, 0.2);
  assert.equal(l.font, 'system');
  const o = cleanOverlay({ metrics: ['cpu', 'cpu', 'hack', 'gpu'], corner: 'mitte' }, DEFAULTS.overlay);
  assert.deepEqual(o.metrics, ['cpu', 'gpu']);
  assert.equal(o.corner, 'tr');
});

// ------------------------------------------------------------------ Prozesse
const win = (pid, name, p, extra = {}) => ({ pid, name, path: p, command: name, cpu: 1, memRss: 1024, priority: 8, ...extra });
const mac = (pid, name, p, user = 'max', extra = {}) => ({ pid, name, path: p, user, cpu: 1, memRss: 1024, nice: 0, ...extra });

test('Windows: Systemprozesse, Spiele, Apps, Hintergrund richtig erkannt', () => {
  const c = (p) => procs.classify(p, { platform: 'win32', selfPids: [999] });
  assert.equal(c(win(4, 'System', '')), 'system');
  assert.equal(c(win(800, 'svchost.exe', 'C:\\Windows\\System32')), 'system');
  assert.equal(c(win(801, 'explorer.exe', 'C:\\Windows')), 'system');
  assert.equal(c(win(900, 'cs2.exe', 'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64')), 'game');
  assert.equal(c(win(901, 'FortniteClient-Win64-Shipping.exe', 'C:\\Program Files\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64')), 'game');
  assert.equal(c(win(902, 'steamwebhelper.exe', 'C:\\Program Files (x86)\\Steam\\bin\\cef')), 'background');
  assert.equal(c(win(903, 'EasyAntiCheat.exe', 'C:\\Program Files (x86)\\EasyAntiCheat')), 'app');
  assert.equal(c(win(904, 'chrome.exe', 'C:\\Program Files\\Google\\Chrome\\Application')), 'app');
  assert.equal(c(win(905, 'OneDrive.exe', 'C:\\Users\\max\\AppData\\Local\\Microsoft\\OneDrive')), 'background');
  assert.equal(c(win(999, 'SlimManager.exe', 'C:\\x')), 'self');
  assert.equal(procs.classify(win(906, 'MeinSpiel.exe', 'C:\\Spiele'), { platform: 'win32', games: ['MeinSpiel.exe'] }), 'game', 'eigene Spiele-Liste');
});

test('Mac: System, Apps und Helfer', () => {
  const c = (p) => procs.classify(p, { platform: 'darwin' });
  assert.equal(c(mac(100, 'WindowServer', '/System/Library/PrivateFrameworks/SkyLight.framework/Resources', '_windowserver')), 'system');
  assert.equal(c(mac(101, 'Finder', '/System/Library/CoreServices/Finder.app/Contents/MacOS')), 'system');
  assert.equal(c(mac(102, 'Google Chrome', '/Applications/Google Chrome.app/Contents/MacOS')), 'app');
  assert.equal(c(mac(103, 'Google Chrome Helper (Renderer)', '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS')), 'background');
  assert.equal(c(mac(104, 'Minecraft', '/Users/max/Library/Application Support/Steam/steamapps/common/Game/Game.app/Contents/MacOS')), 'game');
});

test('Gruppieren: Helfer landen bei ihrer App, CPU wird zusammengezählt', () => {
  const flat = procs.normalize(
    [
      mac(501, 'Google Chrome', '/Applications/Google Chrome.app/Contents/MacOS', 'max', { cpu: 40 }),
      mac(502, 'Google Chrome Helper', '/Applications/Google Chrome.app/Contents/Frameworks/Helpers/Google Chrome Helper.app/Contents/MacOS', 'max', { cpu: 40 }),
      mac(503, 'Spotify', '/Applications/Spotify.app/Contents/MacOS', 'max', { cpu: 8 }),
    ],
    { platform: 'darwin', cores: 8 },
  );
  assert.equal(flat[0].cpu, 5, 'Mac zählt pro Kern → auf Gesamt-CPU umgerechnet');
  assert.equal(flat[0].path, '/Applications/Google Chrome.app', 'Symbol vom .app-Paket');
  const g = procs.group(flat);
  const chrome = g.find((x) => x.name === 'Google Chrome');
  assert.equal(chrome.count, 2);
  assert.equal(chrome.cpu, 10);
  assert.equal(chrome.kind, 'app');
  assert.deepEqual(chrome.pids.sort(), [501, 502]);
});

test('Windows: CPU bleibt wie geliefert, Symbol aus der .exe, Prioritäts-Stufen', () => {
  const [p] = procs.normalize([win(10, 'chrome.exe', 'C:\\Program Files\\Google\\Chrome\\Application', { cpu: 12.34, priority: 13 })], { platform: 'win32', cores: 8 });
  assert.equal(p.cpu, 12.3);
  assert.equal(p.app, 'Google Chrome');
  assert.equal(p.prio, 'high');
  assert.equal(p.path, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  assert.deepEqual([4, 6, 8, 10, 13].map((v) => procs.priorityLevel(v, 'win32')), ['low', 'below', 'normal', 'above', 'high']);
  assert.deepEqual([19, 10, 0, -7, -14].map((v) => procs.niceLevel(v)), ['low', 'below', 'normal', 'above', 'high']);
});

test('Geschützt: System, eigene App und PID ≤ 4', () => {
  assert.ok(procs.isProtected({ pid: 500, kind: 'system' }));
  assert.ok(procs.isProtected({ pid: 500, kind: 'self' }));
  assert.ok(procs.isProtected({ pid: 4, kind: 'app' }));
  assert.ok(!procs.isProtected({ pid: 500, kind: 'app' }));
});

test('Beenden: niemals PID ≤ 4 oder sich selbst; "schon weg" zählt als erledigt', () => {
  const killed = [];
  const killer = (pid) => {
    if (pid === 77) throw Object.assign(new Error('x'), { code: 'ESRCH' });
    if (pid === 88) throw Object.assign(new Error('x'), { code: 'EPERM' });
    killed.push(pid);
  };
  const r = procs.killPids([0, 4, process.pid, 50, 77, 88], killer);
  assert.deepEqual(killed, [50]);
  assert.equal(r.ok, 2);
  assert.equal(r.failed, 4);
  assert.equal(r.error, 'admin');
});

test('Priorität setzen: Fehler werden verständlich', () => {
  assert.deepEqual(procs.setPriority(1, 'turbo'), { ok: false, error: 'bad-level' });
  const deny = () => {
    throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
  };
  assert.equal(procs.setPriority(123, 'high', deny).error, 'admin');
  const calls = [];
  assert.ok(procs.setPriority(123, 'below', (pid, v) => calls.push([pid, v])).ok);
  assert.deepEqual(calls, [[123, os.constants.priority.PRIORITY_BELOW_NORMAL]]);
});

test('Echte Priorität eines eigenen Kindprozesses senken', async () => {
  const { spawn } = require('node:child_process');
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},5000)'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(procs.setPriority(child.pid, 'below').ok);
  assert.equal(procs.getPriority(child.pid), 'below');
  child.kill();
});

// ------------------------------------------------------------------ Boost
const P = (n, app, kind, prio = 'normal', name = app + '.exe') => ({ pid: 100 + n, app, name, kind, prio, cpu: 0, mem: 0 });
const LIST = [
  P(1, 'Game', 'game'), P(2, 'Game', 'game'), P(3, 'Chrome', 'app'), P(4, 'Updater', 'background'), P(5, 'svchost', 'system'),
  P(6, 'Discord', 'app'), P(7, 'Other', 'game'), P(8, 'Low', 'app', 'low'), P(9, 'SlimManager', 'self'),
];
const GAME_CFG = { raiseGame: true, lowerOthers: true, freezeBg: false, freezeList: [], closeList: [], cores: false, power: false, trimRam: false };

/** Attrappe für tweaks.cjs – merkt sich alles */
function fakeTweaks() {
  const log = [];
  return {
    log,
    freeze: async (p) => (log.push(['freeze', ...p]), p),
    unfreeze: async (p) => log.push(['unfreeze', ...p]),
    limitCores: async (p) => (log.push(['cores', ...p]), p),
    restoreCores: async (p) => log.push(['uncores', ...p]),
    trim: async (p) => (log.push(['trim', ...p]), p.length),
    power: async (m) => (log.push(['power', m]), m),
    restorePower: async () => log.push(['unpower']),
    pauseServices: async () => (log.push(['services']), { ok: true, stopped: 3 }),
    resumeServices: () => log.push(['unservices']),
    noteBackground: () => {},
  };
}

test('Ausnahmen erkennen auch andere Schreibweisen', () => {
  const { matches } = require('../core/lib/boost.cjs');
  const p = (app, name) => ({ app, name });
  assert.ok(matches('Logitech G HUB', p('lghub', 'lghub.exe')));
  assert.ok(matches('Corsair iCUE', p('iCUE', 'iCUE.exe')));
  assert.ok(matches('Discord', p('Discord', 'Discord.exe')));
  assert.ok(matches('OBS', p('OBS Studio', 'obs64.exe')));
  assert.ok(matches('Elgato', p('WaveLink', 'WaveLink.exe')));
  assert.ok(!matches('Discord', p('Google Chrome', 'chrome.exe')));
  assert.ok(!matches('x', p('xbox', 'xbox.exe')), 'zu kurze Einträge passen nicht überall');
});

test('Boost-Plan: Spiel hoch, Apps/Hintergrund runter, System & andere Spiele unberührt', () => {
  const plan = planBoost(LIST, { targetApp: 'game', cfg: { ...GAME_CFG, closeList: ['Discord'] } });
  assert.deepEqual(plan.raise, [101, 102]);
  assert.deepEqual(plan.lower, [103, 104]);
  assert.deepEqual(plan.kill, [106]);
  const soft = planBoost(LIST, { targetApp: 'Game', cfg: { ...GAME_CFG, lowerOthers: false, raiseGame: false } });
  assert.deepEqual([soft.raise, soft.lower, soft.kill], [[], [], []]);
});

test('Boost-Plan: Ausnahmen, Anti-Cheat und Launcher bleiben unberührt', () => {
  const list = [
    ...LIST,
    P(20, 'EasyAntiCheat', 'app', 'normal', 'EasyAntiCheat.exe'),
    P(21, 'Steam', 'app', 'normal', 'steam.exe'),
    P(22, 'Steam', 'background', 'normal', 'steamwebhelper.exe'),
    P(23, 'lghub', 'background', 'normal', 'lghub.exe'),
  ];
  const plan = planBoost(list, { targetApp: 'Game', exceptions: ['Discord', 'Logitech G HUB'], cfg: { ...GAME_CFG, freezeBg: true, freezeList: ['Steam'], closeList: ['Steam', 'EasyAntiCheat'] } });
  const all = [...plan.lower, ...plan.freeze, ...plan.kill];
  assert.ok(!all.includes(120), 'Anti-Cheat nie anfassen');
  assert.ok(!plan.freeze.includes(121) && !plan.kill.includes(121), 'Launcher nie einfrieren/schließen');
  assert.ok(plan.lower.includes(121), 'Launcher darf gebremst werden');
  assert.ok(!all.includes(106) && !all.includes(123), 'Ausnahmen bleiben unberührt');
  assert.deepEqual(plan.kept.sort(), [106, 123]);
  assert.ok(plan.freeze.includes(104), 'reines Hintergrund-Programm wird eingefroren');
  assert.ok(!plan.freeze.includes(103), 'App mit Fenster nicht automatisch einfrieren');
});

test('Boost-Plan: automatisch nur bekannten Ballast einfrieren – keine Kommandozeilen-Programme', () => {
  const list = [P(1, 'Game', 'game'), P(2, 'node', 'background', 'normal', 'node'), P(3, 'curl', 'background', 'normal', 'curl'), P(4, 'GoogleUpdater', 'background'), P(5, 'Dropbox', 'background')];
  const plan = planBoost(list, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true } });
  assert.deepEqual(plan.freeze, [104, 105]);
  assert.ok(plan.lower.includes(102) && plan.lower.includes(103), 'nur gebremst');
  const own = planBoost(list, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: false, freezeList: ['node'] } });
  assert.deepEqual(own.freeze, [102], 'eigene Liste friert alles ein, was man will');
});

test('Boost-Plan: Helfer einer App werden nicht eingefroren, wenn die App selbst läuft', () => {
  const list = [P(1, 'Game', 'game'), P(2, 'Chrome', 'app', 'normal', 'chrome.exe'), P(3, 'Chrome', 'background', 'normal', 'chrome_crashpad_handler.exe'), P(4, 'OneDrive', 'background')];
  const plan = planBoost(list, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true } });
  assert.deepEqual(plan.freeze, [104]);
});

test('Fokus-Modus bremst nie Apps, ihre Helfer oder Kommandozeilen-Programme – nur Ballast', () => {
  const list = [P(1, 'Chrome', 'app', 'normal', 'chrome'), P(2, 'Chrome', 'background', 'normal', 'Chrome Helper (Renderer)'), P(3, 'node', 'background', 'normal', 'node'), P(4, 'GoogleUpdater', 'background'), P(5, 'Dropbox', 'background')];
  const plan = planBoost(list, { mode: 'focus', cfg: { lowerOthers: true, freezeBg: false, freezeList: [], closeList: [] } });
  assert.deepEqual(plan.lower.sort(), [104, 105]);
});

test('Fokus-Modus: kein Spiel nötig, nichts wird hochgestuft, keine Kerne/RAM-Tricks', () => {
  const plan = planBoost(LIST, { mode: 'focus', cfg: { lowerOthers: true, freezeBg: true, freezeList: [], closeList: ['Discord'], cores: true, trimRam: true } });
  assert.deepEqual(plan.raise, []);
  assert.deepEqual(plan.freeze, [104]);
  assert.deepEqual(plan.kill, [106]);
  assert.deepEqual(plan.cores, []);
  assert.deepEqual(plan.trim, []);
});

test('Boost: alles wird beim Beenden zurückgesetzt, Zusammenfassung stimmt', async () => {
  const calls = [];
  const setter = (pid, v) => {
    if (pid === 102) throw Object.assign(new Error('x'), { code: 'EACCES' }); // z. B. Anti-Cheat
    calls.push([pid, v]);
  };
  const killed = [];
  const tw = fakeTweaks();
  const b = new Boost({ setter, killer: (pid) => killed.push(pid), background: null, tweaks: tw });
  const st = await b.start(LIST, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true, closeList: ['Discord'], cores: true, power: true, trimRam: true } });
  assert.equal(st.active, true);
  assert.equal(st.raised, 1);
  assert.equal(st.raiseError, 'admin');
  assert.equal(st.lowered, 1, 'Chrome gebremst (Updater ist eingefroren)');
  assert.equal(st.frozen, 1);
  assert.equal(st.closed, 1);
  assert.equal(st.power, 'high');
  assert.deepEqual(killed, [106]);
  b.record({ cpu: 50, gpu: 90, cpuTemp: 70, gpuTemp: 80 });
  b.record({ cpu: 70, gpu: null, cpuTemp: 75, gpuTemp: null });
  calls.length = 0;
  const sum = await b.stop();
  assert.deepEqual(calls.map((c) => c[0]).sort(), [101, 103]);
  assert.ok(calls.every((c) => c[1] === os.constants.priority.PRIORITY_NORMAL));
  const ops = tw.log.map((x) => x[0]);
  for (const op of ['unfreeze', 'uncores', 'unpower']) assert.ok(ops.includes(op), op + ' fehlt');
  assert.equal(sum.avgCpu, 60);
  assert.equal(sum.avgGpu, 90);
  assert.equal(sum.maxCpuTemp, 75);
  assert.equal(b.active, false);
  assert.equal(await b.stop(), null, 'zweimal beenden ist harmlos');
});

test('Boost: Dienste pausieren läuft im Hintergrund und wird beim Beenden zurückgenommen', async () => {
  const tw = fakeTweaks();
  const b = new Boost({ setter: () => {}, killer: () => {}, background: null, tweaks: tw });
  await b.start(LIST, { mode: 'focus', cfg: { lowerOthers: false, freezeBg: false, freezeList: [], closeList: [], quiet: true, services: true } });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(b.state().services, 3);
  assert.equal(b.state().power, 'quiet');
  await b.stop();
  assert.ok(tw.log.some((x) => x[0] === 'unservices'));
});

test('Boost am Mac: Bremsen über Hintergrund-Modus, wird wieder aufgehoben', async () => {
  const bg = [];
  const b = new Boost({ setter: () => {}, killer: () => {}, background: (pid, on) => (bg.push([pid, on]), { ok: true }) });
  const st = await b.start(LIST, { targetApp: 'Game', cfg: GAME_CFG });
  assert.equal(st.lowered, 4); // Chrome, Updater, Discord, Low – auch schon gebremste
  await b.stop();
  assert.deepEqual(bg, [[103, true], [104, true], [106, true], [108, true], [103, false], [104, false], [106, false], [108, false]]);
});

test('Boost: neue Prozesse des Spiels und neue Hintergrund-Programme werden nachgezogen', async () => {
  const calls = [];
  const tw = fakeTweaks();
  const b = new Boost({ setter: (pid) => calls.push(pid), killer: () => {}, background: null, tweaks: tw });
  await b.start([P(1, 'Game', 'game')], { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true } });
  b.follow([P(1, 'Game', 'game', 'high'), P(10, 'Game', 'game'), P(11, 'Chrome', 'app'), P(12, 'Updater', 'background')]);
  await b.busy;
  assert.deepEqual(calls, [101, 110, 111]);
  assert.ok(tw.log.some((x) => x[0] === 'freeze' && x.includes(112)), 'neuer Updater eingefroren');
  await b.stop();
});

// ------------------------------------------------------------------ Tweaks
test('Energieplan-Werte lesen (sprachunabhängig) und Kern-Maske', () => {
  const { parsePowerQuery, backgroundMask } = require('../core/lib/tweaks.cjs');
  const out = `GUID des Energieschemas: 381b4222-f694-41f0-9685-ff5bb260df2e  (Ausbalanciert)
    GUID der Untergruppe: 54533251-82be-4824-96c1-47b60b740d00  (Prozessorenergieverwaltung)
      GUID der Energieeinstellung: bc5038f7-23e0-4960-96da-33abaf5935ec  (Maximaler Leistungszustand des Prozessors)
      Minimaler möglicher Einstellungswert: 0x00000000
      Maximaler möglicher Einstellungswert: 0x00000064
      Mögliche Einstellungsschritte: 0x00000001
      Index der aktuellen Wechselstromeinstellung: 0x00000064
      Index der aktuellen Gleichstromeinstellung: 0x0000005a`;
  assert.deepEqual(parsePowerQuery(out), { ac: 100, dc: 90 });
  assert.equal(parsePowerQuery('kaputt'), null);
  assert.equal(backgroundMask(8), String(0b11000000));
  assert.equal(backgroundMask(4), String(0b1000));
  assert.equal(backgroundMask(1), '1');
  assert.equal(BigInt(backgroundMask(64)) >> 48n, 0xffffn);
});

test('Windows-Energieplan: Höchstleistung + Rückweg werden notiert', async () => {
  const { Tweaks, HIGH_PERF } = require('../core/lib/tweaks.cjs');
  const calls = [];
  const exec = (cmd, args, _o, cb) => {
    calls.push(args.join(' '));
    if (args[0] === '/getactivescheme') return cb(null, 'Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)');
    if (args[0] === '/list') return cb(null, `381b4222-f694-41f0-9685-ff5bb260df2e (Balanced) *\n${HIGH_PERF}  (High performance)`);
    cb(null, '');
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slimmanager-tw-'));
  const tw = new Tweaks({ platform: 'win32', dir, exec, spawner: () => ({ stdin: { write() {} }, stdout: { on() {} }, on() {}, exitCode: null }) });
  tw.cmd = async () => true; // Helfer nicht wirklich starten
  assert.equal(await tw.power('high'), 'high');
  assert.ok(calls.includes(`/setactive ${HIGH_PERF}`));
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'undo.json'), 'utf8')).power[0].includes('381b4222'), 'Rückweg im Notizbuch');
  calls.length = 0;
  await tw.restorePower();
  assert.deepEqual(calls, ['/setactive 381b4222-f694-41f0-9685-ff5bb260df2e']);
  assert.ok(!fs.existsSync(path.join(dir, 'undo.json')), 'Notizbuch nach dem Zurücksetzen leer');
});

test('Admin-Helfer-Skript: startet nur angehaltene Dienste neu und wartet auf SlimManager', () => {
  const { servicesScript, SERVICES } = require('../core/lib/tweaks.cjs');
  const sc = servicesScript(1234, "C:\\Temp\\it's.flag");
  assert.match(sc, /\$parent = 1234/);
  assert.match(sc, /it''s\.flag/, 'Anführungszeichen maskiert');
  for (const n of SERVICES) assert.ok(sc.includes(`'${n}'`));
  assert.match(sc, /Get-Process -Id \$parent/);
  assert.match(sc, /foreach \(\$n in \$stopped\) \{ Start-Service/);
});

test('Mac: Einfrieren echt – und der Wächter taut nach einem "Absturz" auf', { skip: process.platform === 'win32' }, async () => {
  const { spawn, execFileSync } = require('node:child_process');
  const { Tweaks } = require('../core/lib/tweaks.cjs');
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 200));
  const state = () => execFileSync('ps', ['-o', 'stat=', '-p', String(child.pid)]).toString().trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slimmanager-tw-'));
  // Wächter mit dem normalen Node starten (in der App: Electron im Node-Modus)
  const tw = new Tweaks({ dir, spawner: (cmd, args, o) => spawn(process.execPath, args, o) });
  const frozen = await tw.freeze([child.pid]);
  assert.deepEqual(frozen, [child.pid]);
  await new Promise((r) => setTimeout(r, 150));
  assert.match(state(), /T/, 'Prozess ist angehalten');
  assert.ok(fs.existsSync(path.join(dir, 'undo.json')), 'im Notizbuch');
  // "Absturz": Verbindung zum Wächter reißt ab
  tw.watchdog.stdin.destroy();
  await new Promise((r) => setTimeout(r, 600));
  assert.doesNotMatch(state(), /T/, 'Wächter hat aufgetaut');
  // Beim nächsten Start räumt recover() das Notizbuch auf
  const again = new Tweaks({ dir, spawner: (cmd, args, o) => spawn(process.execPath, args, o) });
  assert.equal(await again.recover(), true);
  assert.ok(!fs.existsSync(path.join(dir, 'undo.json')));
  again.close();
  child.kill();
});

test('Spiel-Erkennung nimmt das größte laufende Spiel', () => {
  assert.equal(detectGame([{ name: 'A', kind: 'game', mem: 10 }, { name: 'B', kind: 'game', mem: 99 }, { name: 'C', kind: 'app', mem: 999 }]), 'B');
  assert.equal(detectGame([{ name: 'C', kind: 'app', mem: 1 }]), null);
});

// ------------------------------------------------------------------ Messwerte
test('Ringpuffer und Raten', () => {
  const r = new Ring(3);
  [1, 2, 3, 4].forEach((v) => r.push(v));
  assert.deepEqual(r.last(), [2, 3, 4]);
  assert.equal(rate(1000, 3000, 2000), 1000);
  assert.equal(rate(5000, 1000, 1000), null, 'Zähler übergelaufen → kein Unsinn');
  assert.equal(rate(null, 5, 1000), null);
});

test('GPU-Werte aus ioreg (Mac) und nvidia-smi', () => {
  assert.deepEqual(parseIoreg('"Device Utilization %"=12 ... "Device Utilization %"=57,"In use system memory"=1048576'), { util: 57, memUsed: 1048576 });
  assert.deepEqual(parseIoreg('nichts'), { util: null, memUsed: null });
  assert.deepEqual(parseSmi('37, 61, 2048, 8192\n'), { util: 37, temp: 61, memUsed: 2048 * 1048576, memTotal: 8192 * 1048576 });
  assert.equal(parseSmi(''), null);
});

test('Laufwerke: Mac-Hilfsvolumes ausblenden', () => {
  const d = cleanDisks(
    [
      { mount: '/', size: 500e9, used: 10e9, use: 2 },
      { mount: '/System/Volumes/Data', size: 500e9, used: 400e9, use: 80 },
      { mount: '/System/Volumes/VM', size: 500e9, used: 2e9, use: 1 },
      { mount: '/Volumes/USB', size: 64e9, used: 1e9, use: 2 },
      { mount: '/tiny', size: 1e8, used: 1, use: 1 },
    ],
    'darwin',
  );
  assert.deepEqual(d.map((x) => x.label), ['Macintosh HD', '/Volumes/USB']);
});

test('Monitor mit Attrappe: Werte, Verlauf, fehlende Sensoren = null', async () => {
  let rx = 1000;
  const si = {
    cpu: async () => ({ manufacturer: 'Intel', brand: 'Core i7', cores: 8 }),
    osInfo: async () => ({ distro: 'TestOS', release: '1' }),
    graphics: async () => ({ controllers: [{ model: 'Klein', vram: 512 }, { model: 'Groß', vram: 8192 }] }),
    mem: async () => ({ total: 16e9, active: 8e9, swaptotal: 0 }),
    currentLoad: async () => ({ currentLoad: 42.42, cpus: [{ load: 40 }, { load: 44 }] }),
    networkStats: async () => [{ rx_bytes: (rx += 5000), tx_bytes: 10 }],
    disksIO: async () => null,
    cpuCurrentSpeed: async () => ({ avg: 3.2 }),
    fsSize: async () => [],
    battery: async () => ({ hasBattery: false }),
    cpuTemperature: async () => ({ main: null }),
    processes: async () => ({ all: 2, list: [] }),
  };
  const m = new Monitor({ si, platform: 'linux', interval: 50 });
  m.static = await m.readStatic();
  assert.equal(m.static.gpu, 'Groß');
  await m.tick();
  m.prevNet.t -= 1000; // eine Sekunde später
  await m.tick();
  assert.equal(m.snap.cpu, 42.4);
  assert.equal(m.snap.ram, 50);
  assert.equal(m.snap.cpuTemp, null);
  assert.equal(m.snap.swap, null);
  assert.ok(m.snap.netDown > 0);
  assert.equal(m.historyOf(10).cpu.length, 1, 'Verlauf nur im Sekundentakt');
});

// ------------------------------------------------------------------ Windows-Messung (ohne echtes Windows: Ausgaben simuliert)
test('Windows-Prozessliste: CPU aus Rechenzeit-Differenz, Pfade, System ohne Pfad', () => {
  const { parseWinProcs } = require('../core/lib/winsampler.cjs');
  const prev = new Map();
  const a = '4\tSystem\t1000\t1000\t8\t\n1200\tchrome\t5000\t104857600\t8\tC:\\Program Files\\Google\\Chrome\\Application\\chrome.exe\n';
  const first = parseWinProcs(a, prev, 0, 8);
  assert.equal(first.length, 2);
  assert.equal(first[1].cpu, 0, 'erste Messung: noch keine Differenz');
  // 1 s später: chrome hat 2000 ms Rechenzeit verbraucht → 2 von 8 Kernen = 25 %
  const b = '4\tSystem\t1000\t1000\t8\t\n1200\tchrome\t7000\t104857600\t13\tC:\\Program Files\\Google\\Chrome\\Application\\chrome.exe\n';
  const [sys, chrome] = parseWinProcs(b, prev, 1000, 8);
  assert.equal(chrome.cpu, 25);
  assert.equal(chrome.name, 'chrome.exe');
  assert.equal(chrome.path, 'C:\\Program Files\\Google\\Chrome\\Application');
  assert.equal(chrome.memRss, 102400);
  assert.equal(chrome.priority, 13);
  assert.equal(sys.name, 'System');
  assert.equal(procs.classify(sys, { platform: 'win32' }), 'system');
  assert.equal(procs.normalize([chrome], { platform: 'win32', cores: 8 })[0].prio, 'high');
});

test('Windows-GPU pro Prozess, netstat und nvidia-smi pmon lesen', () => {
  const { parseWinGpu, parseNetstat, parsePmon } = require('../core/lib/winsampler.cjs');
  const g = parseWinGpu('GPU 57 2147483648 1200=40,999=17');
  assert.equal(g.util, 57);
  assert.equal(g.memUsed, 2147483648);
  assert.deepEqual([...g.perPid], [[1200, 40], [999, 17]]);
  assert.deepEqual([...parseWinGpu('GPU 0 0 ').perPid], []);
  assert.equal(parseWinGpu('Hallo'), null);
  const ns = 'Schnittstellenstatistik\n\n                           Empfangen            Gesendet\n\nBytes                     123456789           9876543\nUnicastpakete               1000               900\n';
  assert.deepEqual(parseNetstat(ns), { rx: 123456789, tx: 9876543 });
  assert.equal(parseNetstat('nichts'), null);
  const pm = '# gpu        pid  type    sm   mem   enc   dec   command\n# Idx          #   C/G     %     %     %     %   name\n    0       4321     G    63    20     -     -   game.exe\n    0       1200     G     5     2     -     -   chrome.exe\n    0          -     -     -     -     -     -   -\n';
  assert.deepEqual([...parsePmon(pm)], [[4321, 63], [1200, 5]]);
});

test('Windows-Helfer: Anfragen und Antworten passen zusammen (simulierte PowerShell)', async () => {
  const { WinSampler } = require('../core/lib/winsampler.cjs');
  const { EventEmitter } = require('node:events');
  const out = new EventEmitter();
  const fake = { exitCode: null, pid: 4242, stdout: out, on() {}, stdin: { write(line) {
    // Antworten in Stücken liefern, wie es eine echte Pipe tut
    if (line.startsWith('P')) setTimeout(() => (out.emit('data', '1200\tchrome\t500\t1024\t8\tC:\\a\\chrome.exe\n12'), out.emit('data', '\tx\t1\t1\t8\t\nEND\r\n')), 5);
    if (line.startsWith('G')) setTimeout(() => out.emit('data', 'GPU 12 0 1200=12\r\n'), 5);
  }, end() {} } };
  const ws = new WinSampler({ spawner: () => fake });
  const [list, gpu] = await Promise.all([ws.processes(4), ws.gpu()]);
  assert.deepEqual(list.map((p) => p.name), ['chrome.exe', 'x.exe']);
  assert.equal(gpu.perPid.get(1200), 12);
  assert.deepEqual(ws.pids(), [4242]);
});

test('Monitor unter Windows: Prozesse über den Helfer, GPU pro Prozess wird angehängt', async () => {
  const ws = {
    processes: async () => [{ pid: 50, parentPid: 0, name: 'game.exe', cpu: 30, memRss: 1, priority: 8, path: 'D:\\Games', command: 'D:\\Games\\game.exe' }],
    gpu: async () => null,
    net: async () => ({ rx: 1000, tx: 10 }),
    pids: () => [99],
    stop() {},
  };
  const si = { processes: async () => assert.fail('systeminformation soll unter Windows nicht benutzt werden') };
  const m = new Monitor({ si, platform: 'win32', winSampler: ws });
  m.gpuPerPid = new Map([[50, 77]]);
  m.gpuPerPidAt = Date.now();
  let got = null;
  m.on('procs', (l) => (got = l));
  await m.procTick(true);
  assert.equal(got[0].gpu, 77);
  assert.equal(procs.group(procs.normalize(got, { platform: 'win32', cores: 4 }))[0].gpu, 77);
  assert.deepEqual(m.childPids(), [99]);
});

test('Prozessliste-Stufen: "medium" misst höchstens alle 5 s', async () => {
  let n = 0;
  const m = new Monitor({ si: { processes: async () => (n++, { list: [] }) }, platform: 'linux' });
  m.setWanted('medium');
  await m.procTick();
  await m.procTick();
  assert.equal(n, 1);
  m.setWanted('off');
  m.procsAt = 0;
  await m.procTick();
  assert.equal(n, 1, 'aus = gar nicht');
});

test('Einstellungen Version 2: Zähl-Animation wird bei alten Einstellungen ausgeschaltet', () => {
  const f = tmp();
  fs.writeFileSync(f, JSON.stringify({ version: 1, look: { anim: true, skin: 'glass' } }));
  const s = new SettingsStore(f);
  assert.equal(s.data.look.anim, false);
  assert.equal(s.data.look.skin, 'glass');
  s.update({ look: { anim: true } });
  assert.equal(new SettingsStore(f).data.look.anim, true, 'danach bleibt die eigene Wahl');
});

test('Mac-Messung: CPU aus os.cpus, vm_stat, netstat, ps', () => {
  const { cpuLoad, parseVmStat, parseSwap, parseNetstatMac, parsePs } = require('../core/lib/macsampler.cjs');
  const c = (u, i) => ({ times: { user: u, nice: 0, sys: 0, irq: 0, idle: i } });
  const l = cpuLoad([c(100, 900), c(0, 1000)], [c(600, 1400), c(0, 2000)]);
  assert.deepEqual(l.cores, [50, 0]);
  assert.equal(l.total, 25);
  const vm = 'Mach Virtual Memory Statistics: (page size of 4096 bytes)\nPages free: 100.\nPages active: 1000.\nPages wired down: 500.\nPages purgeable: 100.\nPages occupied by compressor: 200.\n';
  assert.equal(parseVmStat(vm), (1000 - 100 + 500 + 200) * 4096);
  assert.deepEqual(parseSwap('total = 1024.00M  used = 71.75M  free = 952.25M  (encrypted)'), { total: 1024 * 1048576, used: 71.75 * 1048576 });
  const ns = `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                         10     0       5000       10     0       5000     0
en0        1500  <Link#6>    a4:83:e7:00:00:01    100     0     123456      90     0      65432     0
en0        1500  192.168.1     192.168.1.5        100     -     123456      90     -      65432     -
utun0      1380  <Link#9>                           5     0        500        5     0        400     0`;
  assert.deepEqual(parseNetstatMac(ns), { rx: 123956, tx: 65832 });
  const ps = '  501     1   1.5  286496  55   0 max /Applications/Claude.app/Contents/MacOS/Claude\n    1     0   0.0   9000  37   0 root /sbin/launchd\n';
  const list = parsePs(ps);
  assert.equal(list[0].name, 'Claude');
  assert.equal(list[0].path, '/Applications/Claude.app/Contents/MacOS');
  assert.equal(procs.classify(list[1], { platform: 'darwin' }), 'system');
});

test('Mac-Messung: Befehle laufen mit neutralem Zahlenformat (LC_ALL=C)', async () => {
  const { MacSampler } = require('../core/lib/macsampler.cjs');
  let env = null;
  const m = new MacSampler({ exec: (cmd, args, o, cb) => ((env = o.env), cb(null, '')), cpus: () => [] });
  await m.processes();
  assert.equal(env.LC_ALL, 'C');
});


// ---- Mac: ruhende Apps einfrieren + einzelnes Auftauen
test('Mac-Gaming friert ruhende Apps ein, schont Ausnahmen, Terminal und Launcher', () => {
  const list = [
    { pid: 110, name: 'Game', app: 'Game', kind: 'game', prio: 'normal' },
    { pid: 111, name: 'Safari', app: 'Safari', kind: 'app', prio: 'normal' },
    { pid: 112, name: 'Safari Web Content', app: 'Safari', kind: 'background', prio: 'normal' },
    { pid: 113, name: 'Terminal', app: 'Terminal', kind: 'app', prio: 'normal' },
    { pid: 114, name: 'Spotify', app: 'Spotify', kind: 'app', prio: 'normal' },
    { pid: 115, name: 'steam', app: 'Steam', kind: 'app', prio: 'normal' },
    { pid: 116, name: 'node', app: 'node', kind: 'background', prio: 'normal' },
  ];
  const plan = planBoost(list, { targetApp: 'Game', exceptions: ['Spotify'], idleApps: true, cfg: { ...GAME_CFG, freezeBg: true, level: 'high' } });
  assert.deepEqual(plan.freeze.sort((a, b) => a - b), [111, 112], 'Safari samt Helfer, sonst nichts');
  const off = planBoost(list, { targetApp: 'Game', exceptions: ['Spotify'], idleApps: true, cfg: { ...GAME_CFG, freezeBg: true, level: 'standard' } });
  assert.deepEqual(off.freeze, []);
  const win = planBoost(list, { targetApp: 'Game', exceptions: ['Spotify'], cfg: { ...GAME_CFG, freezeBg: true, level: 'high' } });
  assert.deepEqual(win.freeze, [], 'Hoch pausiert offene Apps nur am Mac');
  const ext = planBoost(list, { targetApp: 'Game', exceptions: ['Spotify'], cfg: { ...GAME_CFG, freezeBg: true, level: 'extreme' } });
  assert.deepEqual(ext.freeze.sort((a, b) => a - b), [111, 112, 116], 'Extrem: auch Windows, auch Kommandozeile – aber nicht Terminal, Ausnahmen, Launcher');
});

test('Einzelnes Programm auftauen: bleibt aufgetaut, Boost läuft weiter', async () => {
  const frozen = [];
  const tweaks = {
    freeze: async (p) => (frozen.push(...p), p),
    unfreeze: async (p) => p.forEach((x) => frozen.splice(frozen.indexOf(x), 1)),
    limitCores: async (p) => p, restoreCores: async () => {}, trim: async () => 0, power: async () => null,
    restorePower: async () => {}, resumeServices: () => {}, pauseServices: async () => ({ ok: true }),
  };
  const b = new Boost({ setter: () => {}, killer: () => {}, tweaks });
  const list = [{ pid: 101, name: 'Game', app: 'Game', kind: 'game', prio: 'normal' }, { pid: 102, name: 'OneDrive', app: 'OneDrive', kind: 'background', prio: 'normal' }, { pid: 103, name: 'Dropbox', app: 'Dropbox', kind: 'background', prio: 'normal' }];
  await b.start(list, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true } });
  assert.deepEqual([...b.frozenPids()].sort(), [102, 103]);
  assert.equal(await b.unfreezePids([102, 999]), 1, 'nur eingefrorene zählen');
  assert.deepEqual([...b.frozenPids()], [103]);
  assert.deepEqual(frozen, [103]);
  assert.equal(b.state().frozen, 1);
  assert.equal(await b.unfreezePids([102]), 0, 'zweites Mal: nichts zu tun');
  b.follow(list); // bekannte Prozesse → nichts Neues
  assert.ok(b.active);
  await b.stop();
  assert.deepEqual(frozen, [], 'am Ende ist alles aufgetaut');
});

/** Mac: "Hoch" (Ausgleich für fehlenden Energieplan), sonst "Standard" (Hoch fragt unter Windows nach Admin-Rechten) */
const GAME_LEVEL = process.platform === 'darwin' ? 'high' : 'standard';

test('Stufe aus alten Testversionen: Standard des Systems, Altlasten entfernt', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-')), 's.json');
  fs.writeFileSync(f, JSON.stringify({ boost: { game: { level: 'strong', freezeApps: true } } }));
  assert.equal(new SettingsStore(f).data.boost.game.level, GAME_LEVEL);
  assert.equal(new SettingsStore(f).data.boost.game.freezeApps, undefined);
  fs.writeFileSync(f, JSON.stringify({ boost: { game: { level: 'extreme' } } }));
  const d = new SettingsStore(f).data.boost.game;
  assert.equal(d.level, 'extreme');
});

test('Gaming Extrem: was an pausierten Apps hängt, pausiert mit – was zum Spiel, Launcher oder zu Ausnahmen gehört, läuft', () => {
  const K = (pid, app, kind, ppid = 0) => ({ pid, name: app, app, kind, prio: 'normal', ppid });
  const list = [
    K(301, 'Game', 'game'), K(302, 'gamehelper', 'background', 301), K(303, 'Terminal', 'app'), K(304, 'zsh', 'background', 303), K(305, 'curl', 'background', 304),
    K(306, 'Code', 'app'), K(307, 'node', 'background', 306), K(308, 'Steam', 'app'), K(309, 'overlay', 'background', 308), K(310, 'OBS', 'app'), K(311, 'ffmpeg', 'background', 310),
    K(312, 'Karabiner-Elements', 'app'), K(313, 'karabiner_grabber', 'background'),
  ];
  const freeze = (level, idleApps) => planBoost(list, { targetApp: 'Game', exceptions: ['OBS'], idleApps, cfg: { ...GAME_CFG, freezeBg: true, level } }).freeze.sort((a, b) => a - b);
  for (const idle of [true, false]) assert.deepEqual(freeze('extreme', idle), [304, 305, 306, 307], 'Downloads, Kommandozeile und Editor – nicht Terminal, Launcher, OBS oder Tastatur-Werkzeuge');
  assert.deepEqual(freeze('high', true), [306], 'Hoch am Mac: offene Apps, Entwickler-Werkzeuge laufen weiter');
  assert.deepEqual(freeze('high', false), [], 'Hoch unter Windows: offene Apps nur sparsam');
});

test('Neuer Ballast wird nur einmal eingefroren (auch nach der Schonfrist) und bleibt von Hand aufgetaut', async () => {
  const tw = fakeTweaks();
  const b = new Boost({ setter: () => {}, killer: () => {}, background: null, tweaks: tw });
  const base = [P(1, 'Game', 'game')];
  await b.start(base, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true, level: 'standard' } });
  const list = [...base, P(77, 'OneDrive', 'background'), P(78, 'Dropbox', 'background')];
  const count = (pid) => tw.log.filter((x) => x[0] === 'freeze').flatMap((x) => x.slice(1)).filter((p) => p === pid).length;
  const t0 = Date.now();
  b.follow(list, t0);
  await b.busy;
  assert.deepEqual([count(177), count(178)], [1, 1], 'Ballast sofort');
  assert.equal(await b.unfreezePids([178]), 1);
  assert.ok(!b.state().list.some((a) => a.app === 'Dropbox' && a.acts.includes('frozen')), 'Liste nachgeführt');
  b.follow(list, t0 + 31_000);
  await b.busy;
  assert.deepEqual([count(177), count(178)], [1, 1], 'nach der Schonfrist nicht noch einmal');
  assert.equal(b.state().frozen, 1);
  await b.stop();
});

// ------------------------------------------------------------------ Stufen (Standard / Hoch / Extrem)
const W = (n, app, kind, extra = {}) => ({ pid: 200 + n, app, name: extra.name || app + '.exe', kind, prio: 'normal', cpu: 0, mem: 0, ppid: 0, win: kind === 'app', ...extra });
const LEVEL_LIST = [
  W(1, 'explorer', 'system'),
  W(2, 'Word', 'app', { ppid: 201 }),
  W(3, 'Chrome', 'app', { ppid: 201 }),
  W(4, 'Chrome', 'background', { name: 'chrome_crashpad_handler.exe', ppid: 203, win: false }),
  W(5, 'Code', 'app', { ppid: 201 }),
  W(6, 'node', 'background', { ppid: 205, win: false }), // Entwickler-Server aus dem Editor
  W(7, 'node', 'background', { ppid: 0, win: false }), // verwaister node-Prozess
  W(8, 'TrayTool', 'background', { ppid: 201, win: false }), // Tray-App
  W(9, 'OneDrive', 'background', { ppid: 201, win: false }), // Ballast
  W(10, 'RtkAudUService64', 'background', { ppid: 201, win: false }), // Ton-Treiber
  W(11, 'msedgewebview2', 'background', { ppid: 212, win: false }), // Oberfläche von SlimManager
  W(12, 'SlimManager', 'self', { win: true }),
  W(13, 'Widgets', 'system', { name: 'Widgets.exe' }),
  W(14, 'NordVPN', 'background', { ppid: 201, win: false }),
  W(15, 'Steam', 'background', { name: 'steam.exe', ppid: 201, win: false }),
];
const FOCUS = (level) => ({ level, lowerOthers: true, freezeBg: true, freezeList: [], closeList: [], quiet: true, services: false });

test('Fokus Standard: nur Ballast einfrieren, übriger Hintergrund in den Effizienzmodus – Apps unberührt', () => {
  const plan = planBoost(LEVEL_LIST, { mode: 'focus', cfg: FOCUS('standard') });
  assert.deepEqual(plan.freeze, [209]);
  assert.ok(plan.eco.includes(208), 'Tray-App sparsam');
  for (const pid of [202, 203, 204, 205, 206]) assert.ok(![...plan.freeze, ...plan.eco, ...plan.lower].includes(pid), `App/Helfer ${pid} unberührt`);
});

test('Fokus Hoch: alles im Hintergrund einfrieren – außer Benutztem, Treibern, VPN und der eigenen Oberfläche', () => {
  const plan = planBoost(LEVEL_LIST, { mode: 'focus', cfg: FOCUS('high') });
  assert.ok(plan.freeze.includes(208) && plan.freeze.includes(209), 'Tray-App + Ballast');
  assert.ok(plan.freeze.includes(215), 'Launcher im Hintergrund darf im Fokus eingefroren werden');
  for (const pid of [202, 203, 204, 205, 206, 207, 210, 211, 214]) assert.ok(!plan.freeze.includes(pid), `${pid} nicht einfrieren`);
  assert.ok(plan.trim.includes(208), 'RAM der eingefrorenen wird freigegeben');
  assert.ok(!plan.freeze.includes(213), 'Windows-Extras erst in Extrem');
});

test('Fokus Extrem: auch verwaiste Werkzeuge und Windows-Extras – offene Apps laufen weiter', () => {
  const plan = planBoost(LEVEL_LIST, { mode: 'focus', cfg: FOCUS('extreme') });
  assert.ok(plan.freeze.includes(207), 'verwaister node');
  assert.ok(plan.freeze.includes(213), 'Widgets');
  for (const pid of [202, 203, 205, 206, 210, 211, 212, 214]) assert.ok(!plan.freeze.includes(pid), `${pid} nicht einfrieren`);
});

test('Gaming Extrem: auch offene Apps pausieren, Spiel bekommt höchste Dienstgüte', () => {
  const list = [...LEVEL_LIST, W(30, 'Game', 'game', { win: true })];
  const plan = planBoost(list, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true, level: 'extreme' } });
  assert.deepEqual(plan.hiqos, [230]);
  assert.ok(plan.freeze.includes(203) && plan.freeze.includes(202), 'Browser & Word pausiert');
  assert.ok(!plan.freeze.includes(215), 'Launcher beim Zocken nie einfrieren');
  assert.ok(!plan.freeze.includes(211) && !plan.freeze.includes(210), 'eigene Oberfläche und Ton bleiben');
  const high = planBoost(list, { targetApp: 'Game', cfg: { ...GAME_CFG, freezeBg: true, level: 'high' } });
  assert.ok(!high.freeze.includes(203) && high.eco.includes(203), 'Hoch: offene Apps nur sparsam');
});

test('Dienste je Stufe: Spiele-Dienste beim Zocken, Treiber und Ausnahmen bleiben', () => {
  const { planServices } = require('../core/lib/boost.cjs');
  assert.deepEqual(planServices([], { level: 'standard' }), []);
  assert.deepEqual(planServices([], { level: 'standard', services: true }), ['wuauserv', 'UsoSvc', 'BITS', 'DoSvc', 'WSearch']);
  const running = [
    { name: 'wuauserv', display: 'Windows Update', path: 'C:\\WINDOWS\\system32\\svchost.exe -k netsvcs' },
    { name: 'Spooler', display: 'Druckwarteschlange', path: 'C:\\WINDOWS\\System32\\spoolsv.exe' },
    { name: 'PrintWorkflowUserSvc_4f1a2', display: 'Druck-Workflow', path: 'C:\\WINDOWS\\system32\\svchost.exe' },
    { name: 'iphlpsvc', display: 'IP-Hilfsdienst', path: 'C:\\WINDOWS\\system32\\svchost.exe' },
    { name: 'XblAuthManager', display: 'Xbox Live', path: 'C:\\WINDOWS\\system32\\svchost.exe' },
    { name: 'AdobeUpdateService', display: 'Adobe Update', path: '"C:\\Program Files (x86)\\Common Files\\Adobe\\Updater\\AdobeUpdateService.exe"' },
    { name: 'RtkAudioUniversalService', display: 'Realtek Audio Universal Service', path: '"C:\\Windows\\System32\\RtkAudUService64.exe"' },
    { name: 'Steam Client Service', display: 'Steam Client Service', path: '"C:\\Program Files (x86)\\Common Files\\Steam\\steamservice.exe" /RunAsService' },
    { name: 'LGHUBUpdaterService', display: 'LGHUB Updater', path: 'C:\\Program Files\\LGHUB\\lghub_updater.exe' },
    { name: 'SomeVendorSvc', display: 'Vendor Helper', path: 'C:\\Program Files\\Vendor\\helper.exe' },
    { name: 'NordVPN Service', display: 'NordVPN Service', path: 'C:\\Program Files\\NordVPN\\nordvpn-service.exe' },
    { name: 'Dnscache', display: 'DNS-Client', path: 'C:\\WINDOWS\\system32\\svchost.exe' },
  ];
  const high = planServices(running, { mode: 'game', level: 'high' });
  assert.deepEqual(high, ['wuauserv', 'AdobeUpdateService']);
  const focusX = planServices(running, { mode: 'focus', level: 'extreme', exceptions: ['Logitech G HUB'] });
  for (const n of ['wuauserv', 'Spooler', 'PrintWorkflowUserSvc_4f1a2', 'XblAuthManager', 'AdobeUpdateService', 'SomeVendorSvc', 'Steam Client Service']) assert.ok(focusX.includes(n), n);
  for (const n of ['RtkAudioUniversalService', 'LGHUBUpdaterService', 'NordVPN Service', 'Dnscache', 'iphlpsvc']) assert.ok(!focusX.includes(n), n + ' bleibt');
  const gameX = planServices(running, { mode: 'game', level: 'extreme' });
  assert.ok(!gameX.includes('Steam Client Service') && !gameX.includes('XblAuthManager'), 'Spiele-Dienste bleiben beim Zocken');
});

test('Boost: Effizienzmodus, Liste "Eingeschränkt" und einzelne App wieder freigeben', async () => {
  const tw = fakeTweaks();
  tw.eco = async (p) => (tw.log.push(['eco', ...p]), p);
  tw.uneco = async (p) => tw.log.push(['uneco', ...p]);
  tw.isAdmin = async () => false;
  tw.lastFailed = [];
  const origFreeze = tw.freeze;
  tw.freeze = async (p) => {
    const ok = await origFreeze(p.filter((x) => x !== 215));
    tw.lastFailed = p.filter((x) => x === 215);
    return ok;
  };
  const prio = [];
  const b = new Boost({ setter: (pid, v) => prio.push([pid, v]), killer: () => {}, background: null, tweaks: tw });
  const st = await b.start(LEVEL_LIST, { mode: 'focus', cfg: FOCUS('high') });
  assert.equal(st.level, 'high');
  assert.equal(st.admin, false);
  assert.equal(st.denied, 1, 'Steam ließ sich nicht einfrieren');
  assert.deepEqual(st.deniedApps, ['Steam']);
  const tray = st.list.find((a) => a.app === 'TrayTool');
  assert.deepEqual(tray.acts, ['frozen']);
  assert.ok(st.list.find((a) => a.app === 'OneDrive'));
  assert.ok(await b.release('TrayTool'));
  assert.ok(tw.log.some((x) => x[0] === 'unfreeze' && x.includes(208)), 'aufgetaut');
  assert.ok(!b.state().list.find((a) => a.app === 'TrayTool'), 'nicht mehr in der Liste');
  // neue Prozesse der freigegebenen App bleiben in Ruhe
  b.follow([...LEVEL_LIST, W(40, 'TrayTool', 'background', { ppid: 201, win: false })]);
  await b.busy;
  assert.ok(!tw.log.some((x) => x[0] === 'freeze' && x.includes(240)));
  assert.equal(await b.release('gibtsnicht'), false);
  await b.stop();
});

test('Windows-Prozessliste mit Fenster- und Eltern-Spalte (nativer Helfer) + alte Form', () => {
  const { parseWinProcs, parseNative } = require('../core/lib/winsampler.cjs');
  const prev = new Map();
  const text = '10\tchrome\t500\t2048\t8\t1\t4\tC:\\Program Files\\Google\\Chrome\\chrome.exe\n11\tnode\t0\t1024\t8\t0\t10\tC:\\node\\node.exe\n12\tSystem\t0\t0\t8\tC:\\x.exe\n';
  const list = parseWinProcs(text, prev, 1000, 4);
  assert.equal(list[0].win, true);
  assert.equal(list[0].parentPid, 4);
  assert.equal(list[1].win, false);
  assert.equal(list[1].parentPid, 10);
  assert.equal(list[2].win, null, 'alte Form ohne Fenster-Spalte');
  assert.equal(list[2].name, 'x.exe');
  assert.deepEqual(parseNative('NET', 'NET 100 200'), { rx: 100, tx: 200 });
  assert.deepEqual(parseNative('MEM', 'MEM 1000 400 50 10'), { total: 1000, active: 600, free: 400, swaptotal: 50, swapused: 10 });
  assert.deepEqual(parseNative('BAT', 'BAT 1 80 1 1'), { hasBattery: true, percent: 80, isCharging: true, acConnected: true });
  assert.equal(parseNative('DISKS', 'DISKS [{"mount":"C:","size":100,"used":25}]')[0].use, 25);
  assert.equal(parseNative('MEM', null), null);
});

test('Windows: Fenster entscheidet App oder Hintergrund', () => {
  const { classify } = require('../core/lib/procs.cjs');
  const base = { pid: 50, name: 'ToolHelper.exe', path: 'C:\\Program Files\\Tool' };
  assert.equal(classify({ ...base, win: true }, { platform: 'win32' }), 'app', 'Helfer-Name, aber mit Fenster');
  assert.equal(classify({ ...base, name: 'Tool.exe', win: false }, { platform: 'win32' }), 'background');
  assert.equal(classify({ ...base, name: 'Tool.exe' }, { platform: 'win32' }), 'app', 'ohne Fenster-Info wie bisher');
});

test('Einstellungen: Stufe wird geprüft', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slimmanager-lvl-')), 's.json');
  const s = new SettingsStore(f);
  assert.equal(s.data.boost.focus.level, 'standard');
  s.update({ boost: { focus: { level: 'extreme' }, game: { level: 'turbo' } } });
  assert.equal(s.data.boost.focus.level, 'extreme');
  assert.equal(s.data.boost.game.level, GAME_LEVEL);
});

test('Fokus drosselt die Leistung nicht mehr von selbst (auch bei alten Einstellungen)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slimmanager-q-'));
  assert.equal(new SettingsStore(path.join(dir, 'neu.json')).data.boost.focus.quiet, false);
  const f = path.join(dir, 'alt.json');
  fs.writeFileSync(f, JSON.stringify({ version: 2, boost: { focus: { quiet: true } } }));
  assert.equal(new SettingsStore(f).data.boost.focus.quiet, false);
});

test('Gaming Extrem unter Windows: Kerne wach, voller Takt, Aufnahme aus – Rückweg in umgekehrter Reihenfolge', async () => {
  const { Tweaks, HIGH_PERF } = require('../core/lib/tweaks.cjs');
  const calls = [];
  const reg = new Map([['GameDVR_Enabled', '0x1']]);
  const exec = (cmd, args, _o, cb) => {
    calls.push(cmd + ' ' + args.join(' '));
    if (cmd === 'reg') {
      if (args[0] === 'query') return reg.has(args[3]) ? cb(null, `    ${args[3]}    REG_DWORD    ${reg.get(args[3])}`) : cb(new Error('nicht da'));
      return cb(null, 'ok');
    }
    if (args[0] === '/getactivescheme') return cb(null, 'Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)');
    if (args[0] === '/list') return cb(null, `381b4222-f694-41f0-9685-ff5bb260df2e (Balanced) *\n${HIGH_PERF}  (High performance)`);
    if (args[0] === '/q') return cb(null, 'Index der aktuellen Wechselstromeinstellung: 0x00000005\nIndex der aktuellen Gleichstromeinstellung: 0x00000005');
    cb(null, '');
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slimmanager-tw-'));
  const tw = new Tweaks({ platform: 'win32', dir, exec, spawner: () => ({ stdin: { write() {} }, stdout: { on() {} }, on() {}, exitCode: null }) });
  tw.cmd = async () => true;
  assert.equal(await tw.power('high', { level: 2 }), 'max');
  for (const s of ['CPMINCORES 100', 'PROCTHROTTLEMIN 100', 'PERFBOOSTMODE 2']) assert.ok(calls.some((c) => c.includes(HIGH_PERF) && c.includes(s)), s);
  assert.equal(await tw.gameCaptureOff(), true);
  assert.ok(calls.some((c) => c.includes('GameDVR_Enabled /t REG_DWORD /d 0')));
  calls.length = 0;
  await tw.restorePower();
  assert.ok(calls[0].startsWith('reg delete') && calls[0].includes('AppCaptureEnabled'), 'zuletzt Geändertes zuerst zurück');
  assert.ok(calls.some((c) => c.includes('GameDVR_Enabled /t REG_DWORD /d 1')), 'alter Wert wieder da');
  assert.ok(calls.at(-1).includes('/setactive 381b4222'), 'zum Schluss wieder der alte Energieplan');
  assert.equal(tw.busy(), false);
});

test('Boost Extrem beim Zocken: Spiel-Extras nur mit Admin-Rechten vollständig', async () => {
  const tw = fakeTweaks();
  tw.isAdmin = async () => true;
  tw.gameCaptureOff = async () => true;
  tw.purgeStandby = async () => true;
  const b = new Boost({ setter: () => {}, killer: () => {}, background: null, tweaks: tw });
  const st = await b.start([P(1, 'Game', 'game')], { targetApp: 'Game', cfg: { ...GAME_CFG, power: true, level: 'extreme' } });
  assert.deepEqual(st.extras, ['capture', 'standby']);
  await b.stop();
  tw.isAdmin = async () => false;
  const st2 = await b.start([P(1, 'Game', 'game')], { targetApp: 'Game', cfg: { ...GAME_CFG, power: true, level: 'extreme' } });
  assert.deepEqual(st2.extras, ['capture']);
  await b.stop();
});

test('Extrem: Windows-Dienste und Treiber (Sitzung 0) werden nie eingefroren', () => {
  const list = [W(1, 'explorer', 'system', { session: 1 }), W(2, 'VendorService', 'background', { win: false, session: 0 }), W(3, 'TrayTool', 'background', { ppid: 201, win: false, session: 1 }), W(4, 'Widgets', 'system', { name: 'Widgets.exe', session: 1 }), W(5, 'TiWorker', 'system', { name: 'TiWorker.exe', session: 0 })];
  const plan = planBoost(list, { mode: 'focus', cfg: FOCUS('extreme') });
  assert.deepEqual(plan.freeze.sort(), [203, 204]);
  assert.ok(!plan.eco.includes(202) && !plan.lower.includes(202));
});

test('Neu gestartete Programme: Schonfrist, danach nur ohne Fenster einschränken', async () => {
  const tw = fakeTweaks();
  const b = new Boost({ setter: () => {}, killer: () => {}, background: null, tweaks: tw });
  const base = [W(1, 'explorer', 'system', { session: 1 })];
  await b.start(base, { mode: 'focus', cfg: FOCUS('extreme') });
  const t0 = Date.now();
  // Firefox startet: noch ohne Fenster – darf nicht eingefroren werden
  const ff = W(50, 'Firefox', 'background', { name: 'firefox.exe', ppid: 201, win: false, session: 1 });
  const tool = W(51, 'TrayTool', 'background', { ppid: 201, win: false, session: 1 });
  b.follow([...base, ff, tool], t0);
  await b.busy;
  assert.ok(!tw.log.some((x) => x[0] === 'freeze' && x.length > 1), 'in der Schonfrist nichts einfrieren');
  // Nach 30 s: Firefox hat ein Fenster → bleibt; das Tray-Programm ist weiter unsichtbar → wird eingefroren
  b.follow([...base, { ...ff, win: true, kind: 'app' }, tool], t0 + 31_000);
  await b.busy;
  const frozen = tw.log.filter((x) => x[0] === 'freeze').flatMap((x) => x.slice(1));
  assert.deepEqual(frozen, [251]);
  await b.stop();
});

test('Eine eingefrorene App selbst starten gibt sie frei (statt dass der Start hängt)', async () => {
  const tw = fakeTweaks();
  const b = new Boost({ setter: () => {}, killer: () => {}, background: null, tweaks: tw });
  const bgFirefox = W(60, 'Firefox', 'background', { name: 'firefox.exe', ppid: 201, win: false, session: 1 });
  const base = [W(1, 'explorer', 'system', { name: 'explorer.exe', session: 1 }), bgFirefox];
  const st = await b.start(base, { mode: 'focus', cfg: FOCUS('extreme') });
  assert.ok(st.list.some((a) => a.app === 'Firefox' && a.acts.includes('frozen')), 'unsichtbarer Firefox eingefroren');
  b.follow([...base, W(61, 'Firefox', 'background', { name: 'firefox.exe', ppid: 201, win: false, session: 1 })]);
  await b.busy;
  assert.ok(tw.log.some((x) => x[0] === 'unfreeze' && x.includes(260)), 'aufgetaut');
  assert.ok(!b.state().list.some((a) => a.app === 'Firefox'));
  assert.ok(!tw.log.some((x) => x[0] === 'freeze' && x.includes(261)));
  await b.stop();
});

test('Beenden: erst auftauen, Dienste zuletzt', async () => {
  const tw = fakeTweaks();
  const b = new Boost({ setter: () => {}, killer: () => {}, background: null, tweaks: tw });
  await b.start(LEVEL_LIST, { mode: 'focus', cfg: { ...FOCUS('high'), quiet: true } });
  await new Promise((r) => setTimeout(r, 10));
  tw.log.length = 0;
  await b.stop();
  const ops = tw.log.map((x) => x[0]);
  assert.ok(ops.indexOf('unfreeze') < ops.indexOf('unpower') && ops.indexOf('unpower') < ops.indexOf('unservices'), ops.join(','));
});

// ------------------------------------------------------------------ Updates
test('Updates: Versionen richtig vergleichen, passender Download', () => {
  const { isNewer, downloadUrl } = require('../core/lib/updates.cjs');
  assert.ok(isNewer('v1.1.0', '1.0.0') && isNewer('1.10.0', '1.9.9') && isNewer('2.0', '1.9.0'));
  for (const v of ['1.1.0', '1.0.9', '1.2.0-beta', 'quatsch', '', null]) assert.ok(!isNewer(v, '1.1.0'), String(v));
  assert.match(downloadUrl('win32', 'x64'), /latest\/download\/SlimManager-Setup\.exe$/);
  assert.match(downloadUrl('darwin', 'arm64'), /SlimManager-Mac\.dmg$/);
  assert.match(downloadUrl('darwin', 'x64'), /SlimManager-Mac-Intel\.dmg$/);
});

test('Updates: höchstens alle 6 Stunden, ohne Internet still, "Später" gilt für diese Version', async () => {
  const { Updates } = require('../core/lib/updates.cjs');
  let now = 1e12;
  let answer = null;
  let asked = 0;
  const u = new Updates({ version: '1.1.0', latest: async () => (asked++, answer), now: () => now, url: 'https://x/y' });
  assert.deepEqual(await u.check(), { ok: false, available: false, current: '1.1.0', latest: null, url: '', dismissed: false });
  await u.check();
  assert.equal(asked, 1, 'nach einem Fehlschlag nicht sofort wieder');
  now += 6 * 60_000;
  answer = '1.2.0';
  assert.equal((await u.check()).available, true);
  await u.check();
  assert.equal(asked, 2);
  assert.equal(u.dismiss().dismissed, true);
  now += 7 * 3600_000;
  answer = '1.3.0';
  const s = await u.check();
  assert.equal(s.latest, '1.3.0');
  assert.equal(s.dismissed, false, 'noch neuere Version meldet sich wieder');
  answer = null;
  const offline = await u.check(true);
  assert.equal(offline.ok, false);
  assert.equal(offline.available, true, 'bekanntes Update bleibt bekannt');
});

test('Updates: liest die Version aus der Weiterleitung von GitHub', async () => {
  const { fetchLatest } = require('../core/lib/updates.cjs');
  let location = 'https://github.com/a/b/releases/tag/v1.4.0';
  const srv = require('node:http').createServer((q, r) => r.writeHead(302, { location }).end());
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/latest`;
  assert.equal(await fetchLatest(url), '1.4.0');
  location = 'https://github.com/login';
  assert.equal(await fetchLatest(url), null);
  await new Promise((r) => srv.close(r));
  assert.equal(await fetchLatest(url), null, 'nicht erreichbar');
});
