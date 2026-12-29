'use strict';
/**
 * Eingriffe ins System für Boost & Fokus – alle umkehrbar und absturzsicher:
 *  - Einfrieren (Prozess pausieren): Windows über NtSuspendProcess, Mac/Linux über SIGSTOP
 *  - Effizienzmodus (Windows 10/11: EcoQoS + Priorität "Leerlauf" – wie im Task-Manager): Programm läuft weiter,
 *    aber auf den sparsamen Kernen mit niedrigem Takt → kühler, leiser. Fürs Spiel das Gegenteil: höchste Dienstgüte.
 *  - CPU-Kerne für Hintergrund-Programme beschränken, Arbeitsspeicher freigeben (Windows)
 *  - Energieplan "Höchstleistung" bzw. "leise" (Turbo aus, passive Kühlung) (Windows, ohne Admin-Rechte)
 *  - Dienste anhalten und angehalten halten (Windows, fragt einmal nach Admin-Rechten)
 *
 * Unter Windows erledigt das ein nativer Helfer in der SlimManager-Programmdatei (SM_HELPER, src-tauri/src/helper.rs);
 * ohne ihn (Entwickeln, Rauchtest) eine PowerShell mit denselben Befehlen.
 *
 * Sicherheitsnetz (dreifach):
 *  1. Normales Ende: Boost.stop() macht alles rückgängig.
 *  2. SlimManager stürzt ab: Ein Wächter-Prozess merkt das (seine Eingabe schließt sich) und taut alles auf,
 *     setzt Kerne und Energieplan zurück. Der Admin-Helfer startet die Dienste neu, sobald SlimManager weg ist.
 *  3. Alles wird zusätzlich in undo.json notiert und beim nächsten Start nachgeholt (z. B. nach einem Neustart).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const HIGH_PERF = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';
const ULTIMATE = 'e9a42b02-d5df-448d-aa00-03f14749eb61';
const GUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Dienste, die während Boost/Fokus pausieren (nur mit Admin-Bestätigung) – Grundliste, die Stufen erweitern sie (boost.cjs) */
const SERVICES = ['wuauserv', 'UsoSvc', 'BITS', 'DoSvc', 'WSearch'];
const SVC_NAME = /^[A-Za-z0-9_.\-@ ]{1,120}$/;

// ------------------------------------------------------------------ Windows-Helfer (PowerShell + C#)
/**
 * Dauerhaft laufende PowerShell, die Befehle über stdin bekommt:
 *   "<id> S <pid>" einfrieren · "<id> R <pid>" auftauen · "<id> T <pid>" RAM freigeben
 *   "<id> A <pid> <maske>" Kerne setzen · "<id> AR <pid>" Kerne zurück · "<id> U <befehl>" Rückgängig-Befehl merken
 *   "<id> RA" alles zurück
 * Antwort: "<id> 1" (geklappt) oder "<id> 0". Schließt sich stdin (SlimManager weg), wird alles zurückgesetzt.
 */
const WIN_HELPER = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class SlimTweak {
  [DllImport("ntdll.dll")] static extern int NtSuspendProcess(IntPtr h);
  [DllImport("ntdll.dll")] static extern int NtResumeProcess(IntPtr h);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("psapi.dll")] static extern bool EmptyWorkingSet(IntPtr h);
  static bool Call(int pid, uint access, int what) {
    IntPtr h = OpenProcess(access, false, pid);
    if (h == IntPtr.Zero) return false;
    bool ok;
    if (what == 0) ok = NtSuspendProcess(h) == 0;
    else if (what == 1) ok = NtResumeProcess(h) == 0;
    else ok = EmptyWorkingSet(h);
    CloseHandle(h);
    return ok;
  }
  public static bool Suspend(int pid) { return Call(pid, 0x0800, 0); }
  public static bool Resume(int pid) { return Call(pid, 0x0800, 1); }
  public static bool Trim(int pid) { return Call(pid, 0x0100 | 0x0400, 2); }
}
"@
$frozen = @{}
$aff = @{}
$undo = New-Object System.Collections.ArrayList
function Restore-All {
  foreach ($p in @($frozen.Keys)) { [void][SlimTweak]::Resume([int]$p) }
  $frozen.Clear()
  foreach ($p in @($aff.Keys)) { try { (Get-Process -Id ([int]$p)).ProcessorAffinity = [IntPtr]([int64]$aff[$p]) } catch {} }
  $aff.Clear()
  foreach ($c in @($undo)) { cmd.exe /d /c $c | Out-Null }
  $undo.Clear()
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { Restore-All; exit }
  $parts = $line.Split(' ', 3)
  $id = $parts[0]; $cmd = $parts[1]; $arg = if ($parts.Length -gt 2) { $parts[2] } else { '' }
  $ok = $false
  try {
    switch ($cmd) {
      'S' { $p = [int]$arg; if ($frozen.ContainsKey($arg)) { $ok = $true } elseif ([SlimTweak]::Suspend($p)) { $frozen[$arg] = 1; $ok = $true } }
      'R' { $p = [int]$arg; if ($frozen.ContainsKey($arg)) { $ok = [SlimTweak]::Resume($p); $frozen.Remove($arg) } else { $ok = $true } }
      'T' { $ok = [SlimTweak]::Trim([int]$arg) }
      'A' {
        $a = $arg.Split(' ')
        $proc = Get-Process -Id ([int]$a[0])
        if (-not $aff.ContainsKey($a[0])) { $aff[$a[0]] = [int64]$proc.ProcessorAffinity }
        $proc.ProcessorAffinity = [IntPtr]([int64]$a[1]); $ok = $true
      }
      'AR' { if ($aff.ContainsKey($arg)) { (Get-Process -Id ([int]$arg)).ProcessorAffinity = [IntPtr]([int64]$aff[$arg]); $aff.Remove($arg) }; $ok = $true }
      'U' { [void]$undo.Add($arg); $ok = $true }
      'UC' { $undo.Clear(); $ok = $true }
      'RA' { Restore-All; $ok = $true }
      'PING' { $ok = $true }
    }
  } catch { $ok = $false }
  [Console]::Out.WriteLine("$id " + ([int]$ok))
}
`;

/** Admin-Helfer: Dienste anhalten, warten bis SlimManager fertig ist (oder weg), Dienste wieder starten. */
function servicesScript(parentPid, flag, list = SERVICES) {
  const names = list.filter((n) => SVC_NAME.test(n)).map((n) => `'${n.replace(/'/g, "''")}'`).join(',');
  const f = flag.replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$parent = ${Number(parentPid)}; $flag = '${f}'`,
    `$stopped = @()`,
    `foreach ($n in @(${names})) { $s = Get-Service -Name $n; if ($s -and $s.Status -eq 'Running') { Stop-Service -Name $n -Force; Start-Sleep -Milliseconds 300; if ((Get-Service -Name $n).Status -ne 'Running') { $stopped += $n } } }`,
    `Set-Content -Path ($flag + '.ok') -Value ($stopped -join ',')`,
    `while ((Get-Process -Id $parent -ErrorAction SilentlyContinue) -and -not (Test-Path $flag)) { Start-Sleep -Seconds 2 }`,
    `foreach ($n in $stopped) { Start-Service -Name $n }`,
    `Remove-Item -Path $flag, ($flag + '.ok') -ErrorAction SilentlyContinue`,
  ].join('\n');
}

/** Aktuelle Netz-/Akku-Werte aus "powercfg /q …" (die letzten beiden Hex-Zahlen – in jeder Windows-Sprache gleich) */
function parsePowerQuery(out) {
  const hex = [...String(out).matchAll(/0x([0-9a-f]{8})/gi)].map((m) => parseInt(m[1], 16));
  return hex.length >= 2 ? { ac: hex[hex.length - 2], dc: hex[hex.length - 1] } : null;
}

/** Kerne für Hintergrund-Programme: die letzten (Anzahl/4, mindestens 1) – als Dezimal-Maske */
function backgroundMask(cores = os.cpus().length) {
  const n = Math.max(1, Math.min(64, cores));
  const k = Math.max(1, Math.floor(n / 4));
  let mask = 0n;
  for (let i = n - k; i < n; i++) mask |= 1n << BigInt(i);
  return mask.toString();
}

// ------------------------------------------------------------------ Tweaks
class Tweaks {
  /**
   * @param {{platform?: string, dir?: string, log?: Function, exec?: Function, spawner?: Function}} [o]
   *   dir = Ordner für undo.json · exec/spawner im Test austauschbar
   */
  constructor({ platform = process.platform, dir = os.tmpdir(), log = () => {}, exec = execFile, spawner = spawn, native = process.env.SM_HELPER || '' } = {}) {
    this.platform = platform;
    this.native = platform === 'win32' ? native : '';
    this.file = path.join(dir, 'undo.json');
    this.log = log;
    this.exec = exec;
    this.spawner = spawner;
    this.helper = null;
    this.wait = new Map();
    this.seq = 0;
    this.journal = this.read();
    this.watchdog = null;
  }

  get win() {
    return this.platform === 'win32';
  }
  /** Was dieses System kann (für die Oberfläche) */
  caps() {
    return { freeze: true, cores: this.win, trim: this.win, power: this.win, services: this.win, eco: this.win && !!this.native, levels: true };
  }

  // ------------------------------------------------------------ Notizbuch (undo.json)
  read() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { frozen: j.frozen || [], affinity: j.affinity || [], power: j.power || [], bg: j.bg || [], eco: j.eco || [], services: j.services || null };
    } catch {
      return { frozen: [], affinity: [], power: [], bg: [], eco: [], services: null };
    }
  }
  /** Ist gerade irgendetwas verändert? */
  busy() {
    const j = this.journal;
    return !!(j.frozen.length || j.affinity.length || j.power.length || j.bg.length || j.eco.length || j.services);
  }
  save() {
    try {
      const empty = !this.busy();
      if (empty) fs.rmSync(this.file, { force: true });
      else fs.writeFileSync(this.file, JSON.stringify(this.journal));
    } catch {
      /* egal */
    }
  }

  // ------------------------------------------------------------ Windows-Helfer
  ensureHelper() {
    if (!this.win) return null;
    if (this.helper && !this.helper.killed && this.helper.exitCode === null) return this.helper;
    let p;
    if (this.native) p = this.spawner(this.native, ['--slim-helper'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    else {
      // Als Skript-Datei starten (statt verschlüsselter Befehlszeile) – Virenscanner mögen das lieber
      const file = this.scriptFile('slimmanager-helper.ps1', WIN_HELPER);
      p = this.spawner('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    }
    this.helper = p;
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const [id, ok] = line.split(' ', 2);
        const data = line.split(' ').slice(2).join(' ');
        const w = this.wait.get(id);
        if (w) {
          this.wait.delete(id);
          w(ok === '1', data);
        }
      }
    });
    p.on('error', (e) => this.log('helper', e));
    p.on('exit', () => {
      if (this.helper === p) this.helper = null;
      for (const w of this.wait.values()) w(false);
      this.wait.clear();
    });
    return p;
  }
  /** Skript neben undo.json ablegen (UTF-8 mit BOM, damit Windows PowerShell Umlaute richtig liest) */
  scriptFile(name, content) {
    const file = path.join(path.dirname(this.file), name);
    try {
      fs.writeFileSync(file, '\ufeff' + content.replace(/\r?\n/g, '\r\n'));
    } catch {
      /* egal – dann schlägt der Start fehl und der Boost läuft ohne diese Extras */
    }
    return file;
  }
  cmd(line, timeout = 8000) {
    return this.cmdData(line, timeout).then((r) => r.ok);
  }
  /** Befehl mit Antwort-Daten: { ok, data } */
  cmdData(line, timeout = 8000) {
    const p = this.ensureHelper();
    if (!p) return Promise.resolve({ ok: false, data: '' });
    const id = String(++this.seq);
    const resolveFalse = () => ({ ok: false, data: '' });
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.wait.delete(id);
        resolve(resolveFalse());
      }, timeout);
      this.wait.set(id, (ok, data = '') => {
        clearTimeout(t);
        resolve({ ok, data });
      });
      try {
        p.stdin.write(`${id} ${line}\n`);
      } catch {
        clearTimeout(t);
        resolve(resolveFalse());
      }
    });
  }

  // ------------------------------------------------------------ Mac/Linux-Wächter
  /** Kleiner Node-Prozess: taut auf und hebt den Hintergrund-Modus auf, falls SlimManager abstürzt */
  ensureWatchdog() {
    if (this.win) return null;
    if (this.watchdog && this.watchdog.exitCode === null) return this.watchdog;
    try {
      // Als eigenständiges Programm (Tauri-Version) startet sich der Kern selbst im Wächter-Modus,
      // sonst (Node/Electron) wird die Wächter-Datei direkt ausgeführt
      let sea = false;
      try {
        sea = require('node:sea').isSea();
      } catch {
        /* ältere Node-Version */
      }
      const p = this.spawner(process.execPath, sea ? ['--watchdog'] : [path.join(__dirname, 'watchdog.cjs')], {
        stdio: ['pipe', 'ignore', 'ignore'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      p.on('error', () => {});
      this.watchdog = p;
      return p;
    } catch {
      return null;
    }
  }
  tell(line) {
    const p = this.ensureWatchdog();
    try {
      p?.stdin.write(line + '\n');
    } catch {
      /* egal */
    }
  }

  // ------------------------------------------------------------ Einfrieren
  /** Einfrieren. Gibt die geklappten pids zurück; this.lastFailed = pids, die nicht gingen (meist fehlende Admin-Rechte) */
  async freeze(pids) {
    const done = [];
    this.lastFailed = [];
    for (const pid of pids) {
      if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid) continue;
      let ok = false;
      if (this.win) ok = await this.cmd(`S ${pid}`);
      else {
        try {
          process.kill(pid, 'SIGSTOP');
          ok = true;
          this.tell(`S ${pid}`);
        } catch {
          ok = false;
        }
      }
      if (ok) done.push(pid);
      else this.lastFailed.push(pid);
    }
    if (done.length) {
      this.journal.frozen.push(...done);
      this.save();
    }
    return done;
  }
  async unfreeze(pids) {
    for (const pid of pids) {
      if (this.win) await this.cmd(`R ${pid}`);
      else {
        try {
          process.kill(pid, 'SIGCONT');
        } catch {
          /* schon weg */
        }
        this.tell(`R ${pid}`);
      }
    }
    const set = new Set(pids);
    this.journal.frozen = this.journal.frozen.filter((p) => !set.has(p));
    this.save();
  }

  // ------------------------------------------------------------ Mac: Hintergrund-Modus merken (für den Wächter)
  noteBackground(pid, on) {
    if (this.win) return;
    this.tell(`${on ? 'B' : 'X'} ${pid}`);
    this.journal.bg = on ? [...new Set([...this.journal.bg, pid])] : this.journal.bg.filter((p) => p !== pid);
    this.save();
  }

  // ------------------------------------------------------------ Kerne & RAM (Windows)
  async limitCores(pids, mask = backgroundMask()) {
    if (!this.win) return [];
    const done = [];
    for (const pid of pids) if (await this.cmd(`A ${pid} ${mask}`)) done.push(pid);
    if (done.length) {
      this.journal.affinity.push(...done);
      this.save();
    }
    return done;
  }
  async restoreCores(pids) {
    if (!this.win) return;
    for (const pid of pids) await this.cmd(`AR ${pid}`);
    const set = new Set(pids);
    this.journal.affinity = this.journal.affinity.filter((p) => !set.has(p));
    this.save();
  }
  async trim(pids) {
    if (!this.win) return 0;
    let n = 0;
    for (const pid of pids) if (await this.cmd(`T ${pid}`)) n++;
    return n;
  }

  // ------------------------------------------------------------ Effizienzmodus / Dienstgüte (Windows, nativer Helfer)
  /** Effizienzmodus an. Gibt die geklappten pids zurück. */
  async eco(pids) {
    if (!this.win || !this.native) return [];
    const done = [];
    for (const pid of pids) if (Number.isInteger(pid) && pid > 4 && pid !== process.pid && (await this.cmd(`E ${pid}`))) done.push(pid);
    if (done.length) {
      this.journal.eco.push(...done);
      this.save();
    }
    return done;
  }
  /** Höchste Dienstgüte fürs Spiel (Windows schiebt es nie auf die sparsamen Kerne) */
  async highQos(pids) {
    if (!this.win || !this.native) return [];
    const done = [];
    for (const pid of pids) if (await this.cmd(`HQ ${pid}`)) done.push(pid);
    if (done.length) {
      this.journal.eco.push(...done);
      this.save();
    }
    return done;
  }
  async uneco(pids) {
    if (!this.win || !this.native) return;
    for (const pid of pids) await this.cmd(`ER ${pid}`);
    const set = new Set(pids);
    this.journal.eco = this.journal.eco.filter((p) => !set.has(p));
    this.save();
  }

  // ------------------------------------------------------------ Spiel-Extras (Windows)
  reg(args) {
    return new Promise((resolve) => this.exec('reg', args, { windowsHide: true, timeout: 8000 }, (err, out) => resolve(err ? null : String(out))));
  }
  /**
   * Hintergrund-Aufnahme der Xbox Game Bar ausschalten (nimmt sonst ständig die letzten Minuten auf und kostet FPS).
   * Merkt sich den alten Wert und stellt ihn danach wieder her. Ohne Admin-Rechte (nur eigener Benutzer).
   */
  async gameCaptureOff() {
    if (!this.win) return false;
    const KEYS = [
      ['HKCU\\System\\GameConfigStore', 'GameDVR_Enabled'],
      ['HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', 'AppCaptureEnabled'],
    ];
    const undo = [];
    let done = false;
    for (const [key, name] of KEYS) {
      const q = await this.reg(['query', key, '/v', name]);
      const old = q && /0x([0-9a-f]+)/i.exec(q);
      if (old && parseInt(old[1], 16) === 0) continue; // schon aus
      if ((await this.reg(['add', key, '/v', name, '/t', 'REG_DWORD', '/d', '0', '/f'])) === null) continue;
      undo.push(old ? `reg add ${key} /v ${name} /t REG_DWORD /d ${parseInt(old[1], 16)} /f` : `reg delete ${key} /v ${name} /f`);
      done = true;
    }
    if (undo.length) {
      this.journal.power.push(...undo);
      this.save();
      for (const u of undo) await this.cmd(`U ${u}`);
    }
    return done;
  }
  /** Arbeitsspeicher-Cache leeren (mehr freier RAM fürs Spiel, weniger Nachlade-Ruckler) – nur mit Admin-Rechten */
  async purgeStandby() {
    if (!this.win || !this.native) return false;
    return this.cmd('PS', 15000);
  }

  // ------------------------------------------------------------ Admin & Dienste-Liste (Windows)
  /** Läuft SlimManager mit Admin-Rechten? (nur mit nativem Helfer sicher feststellbar, sonst null) */
  async isAdmin() {
    if (!this.win) return null;
    if (this.adminKnown !== undefined) return this.adminKnown;
    if (!this.native) return null;
    const r = await this.cmdData('ADM', 4000);
    this.adminKnown = r.ok;
    this.idle();
    return r.ok;
  }
  /** Laufende Dienste: [{name, display, pid, start, path}] (nur nativer Helfer) */
  async listServices() {
    if (!this.win || !this.native) return [];
    const r = await this.cmdData('SV', 15000);
    try {
      return r.ok ? JSON.parse(r.data) : [];
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------ Energieplan (Windows, ohne Admin)
  run(args) {
    return new Promise((resolve) => this.exec('powercfg', args, { windowsHide: true, timeout: 8000 }, (err, out) => resolve(err ? null : String(out))));
  }
  /**
   * 'high' = Höchstleistung (Ultimative/Höchstleistung, sonst Mindest-CPU-Takt 100 %)
   * 'quiet' = Turbo aus (max. 99 % + Boost-Modus aus) → kühler und leiser, aber langsamer (nur auf Wunsch)
   *   opts.level (nur 'high'): 1 = Kerne nicht mehr schlafen legen, 2 = zusätzlich voller Takt + aggressiver Turbo
   * @returns {Promise<string|null>} was eingestellt wurde, oder null
   */
  async power(mode, opts = {}) {
    if (!this.win) return null;
    const active = await this.run(['/getactivescheme']);
    const current = active && GUID_RE.exec(active)?.[0];
    if (!current) return null;
    const undo = [];
    let what = null;
    if (mode === 'high') {
      const list = (await this.run(['/list'])) || '';
      const target = list.toLowerCase().includes(ULTIMATE) ? ULTIMATE : list.toLowerCase().includes(HIGH_PERF) ? HIGH_PERF : null;
      let scheme = current;
      if (target && target !== current.toLowerCase()) {
        if ((await this.run(['/setactive', target])) !== null) {
          undo.push(`powercfg /setactive ${current}`);
          scheme = target;
          what = 'high';
        }
      } else if (!target) {
        what = (await this.setProc(current, 'PROCTHROTTLEMIN', 100, undo)) ? 'high' : null;
      } else what = 'high'; // läuft schon
      const level = opts.level || 0;
      // Hoch: keine CPU-Kerne schlafen legen (kein Aufwach-Ruckeln)
      if (level >= 1 && (await this.setProc(scheme, 'CPMINCORES', 100, undo))) what = 'high';
      // Extrem: voller Takt von Anfang an + aggressiver Turbo (lauter, aber gleichmäßigere Bilder)
      if (level >= 2) {
        if (await this.setProc(scheme, 'PROCTHROTTLEMIN', 100, undo)) what = 'high';
        if (await this.setProc(scheme, 'PERFBOOSTMODE', 2, undo)) what = 'high';
      }
      if (what === 'high' && level >= 1) what = level >= 2 ? 'max' : 'high';
    } else if (mode === 'quiet') {
      what = (await this.setProc(current, 'PROCTHROTTLEMAX', 99, undo)) ? 'quiet' : null;
      // Manche CPUs ignorieren die 99 % – den Boost-Modus zusätzlich ausschalten (versteckte Einstellung, geht trotzdem)
      if (await this.setProc(current, 'PERFBOOSTMODE', 0, undo)) what = 'quiet';
    }
    if (undo.length) {
      this.journal.power.push(...undo);
      this.save();
      for (const u of undo) await this.cmd(`U ${u}`); // auch der Wächter (Helfer) kennt den Rückweg
    }
    return what;
  }
  async setProc(scheme, setting, value, undo) {
    const q = await this.run(['/q', scheme, 'SUB_PROCESSOR', setting]);
    const old = q && parsePowerQuery(q);
    if (!old) return false;
    const a = await this.run(['/setacvalueindex', scheme, 'SUB_PROCESSOR', setting, String(value)]);
    const b = await this.run(['/setdcvalueindex', scheme, 'SUB_PROCESSOR', setting, String(value)]);
    if (a === null && b === null) return false;
    await this.run(['/setactive', scheme]);
    undo.push(`powercfg /setacvalueindex ${scheme} SUB_PROCESSOR ${setting} ${old.ac}`, `powercfg /setdcvalueindex ${scheme} SUB_PROCESSOR ${setting} ${old.dc}`, `powercfg /setactive ${scheme}`);
    return true;
  }
  async restorePower() {
    // Rückwärts, damit z. B. erst die Werte und dann der alte Energieplan zurückkommen
    const cmds = this.journal.power.splice(0).reverse();
    for (const c of cmds) {
      const [prog, ...parts] = c.split(' ');
      if (prog === 'reg') await this.reg(parts);
      else await this.run(parts);
    }
    if (cmds.length && this.win) await this.cmd('UC');
    this.save();
  }

  // ------------------------------------------------------------ Dienste (Windows, Admin)
  /**
   * Startet den Admin-Helfer (Windows fragt einmal nach – oder gar nicht, wenn SlimManager schon Admin ist).
   * Er hält die Dienste an, hält sie angehalten und startet sie danach wieder.
   * Ergebnis: { ok, stopped: Anzahl, names: [...] } oder { ok: false, error }.
   */
  async pauseServices(list = SERVICES) {
    if (!this.win) return { ok: false, error: 'unsupported' };
    const names = [...new Set(list)].filter((n) => SVC_NAME.test(n));
    if (!names.length) return { ok: true, stopped: 0, names: [] };
    const flag = path.join(os.tmpdir(), `slimmanager-svc-${process.pid}-${Date.now()}`);
    let started;
    if (this.native) {
      try {
        fs.writeFileSync(flag + '.list', names.join('\r\n'));
      } catch {
        return { ok: false, error: 'failed' };
      }
      started = await this.cmd(`X --slim-svc ${process.pid} "${flag}"`, 120000);
    } else {
      const file = this.scriptFile('slimmanager-services.ps1', servicesScript(process.pid, flag, names)).replace(/'/g, "''");
      const outer = `Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${file}"'`;
      started = await new Promise((resolve) =>
        this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', outer], { windowsHide: true, timeout: 60000 }, (err) => resolve(!err)),
      );
    }
    if (!started) {
      fs.rmSync(flag + '.list', { force: true });
      return { ok: false, error: 'admin-denied' };
    }
    this.journal.services = flag;
    this.save();
    // Warten, bis der Helfer gemeldet hat, welche Dienste er angehalten hat (viele Dienste brauchen etwas)
    for (let i = 0; i < 240; i++) {
      try {
        const text = fs.readFileSync(flag + '.ok', 'utf8').trim();
        const stopped = text ? text.split(',').map((x) => x.trim()).filter(Boolean) : [];
        return { ok: true, stopped: stopped.length, names: stopped };
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    return { ok: true, stopped: null, names: [] };
  }
  resumeServices() {
    const flag = this.journal.services;
    if (!flag) return;
    try {
      fs.writeFileSync(flag, 'stop'); // Signal an den Admin-Helfer: Dienste wieder starten
    } catch {
      /* egal */
    }
    this.journal.services = null;
    this.save();
  }

  // ------------------------------------------------------------ Alles zurück
  async restoreAll() {
    const j = this.journal;
    await this.unfreeze([...j.frozen]);
    await this.uneco([...j.eco]);
    j.eco = [];
    await this.restoreCores([...j.affinity]);
    for (const pid of [...j.bg]) {
      execFile('/usr/sbin/taskpolicy', ['-B', '-p', String(pid)], () => {});
      this.noteBackground(pid, false);
    }
    await this.restorePower();
    this.resumeServices();
    if (this.win) await this.cmd('RA');
  }

  /** Beim Start: Reste eines abgestürzten Laufs aufräumen (z. B. nach Neustart des PCs) */
  async recover() {
    const j = this.journal;
    if (!this.busy()) return false;
    this.log('recover', JSON.stringify(j));
    await this.restoreAll();
    return true;
  }

  /** Nichts mehr eingefroren/verändert → Helfer beenden (spart Arbeitsspeicher) */
  idle() {
    if (this.busy()) return;
    this.close();
    this.helper = null;
    this.watchdog = null;
  }

  close() {
    try {
      this.helper?.stdin.end();
    } catch {
      /* egal */
    }
    try {
      this.watchdog?.stdin.end();
    } catch {
      /* egal */
    }
  }
}

module.exports = { Tweaks, WIN_HELPER, servicesScript, parsePowerQuery, backgroundMask, SERVICES, HIGH_PERF, ULTIMATE };
