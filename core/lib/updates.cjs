'use strict';
/**
 * Gibt es eine neuere Version? Fragt beim Öffnen des Fensters GitHub nach dem neuesten Release:
 * ".../releases/latest" antwortet mit einer Weiterleitung auf ".../releases/tag/v1.2.0" – mehr als diese
 * Adresse wird nicht gelesen. Gesendet wird nichts über den Nutzer oder den PC. Abschaltbar in den Einstellungen.
 * Im Hintergrund wird nie gefragt (keine Grundlast), und ohne Internet passiert einfach nichts.
 */
const REPO = 'https://github.com/slimbitapps/SlimManager';
const OK_MS = 6 * 3600_000; // nach einer Antwort 6 Stunden Ruhe
const FAIL_MS = 5 * 60_000; // ohne Internet beim nächsten Öffnen nach frühestens 5 Minuten wieder

/** "v1.2.0" → [1, 2, 0]; Vorab-Versionen ("1.2.0-beta") und Unsinn → null */
function parseVersion(v) {
  const m = /^v?(\d{1,5})\.(\d{1,5})(?:\.(\d{1,5}))?$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}
/** Ist a neuer als b? (1.10.0 ist neuer als 1.9.0) */
function isNewer(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** Passender Download für dieses System – immer aus dem neuesten Release */
function downloadUrl(platform = process.platform, arch = process.arch) {
  const file = platform === 'win32' ? 'SlimManager-Setup.exe' : platform === 'darwin' ? (arch === 'arm64' ? 'SlimManager-Mac.dmg' : 'SlimManager-Mac-Intel.dmg') : null;
  return file ? `${REPO}/releases/latest/download/${file}` : `${REPO}/releases/latest`;
}

/** Versionsnummer des neuesten Releases, oder null (kein Internet, unerwartete Antwort) */
function fetchLatest(url = REPO + '/releases/latest', timeout = 8000) {
  return new Promise((resolve) => {
    try {
      const lib = url.startsWith('https:') ? require('node:https') : require('node:http');
      const req = lib.request(url, { method: 'HEAD', headers: { 'User-Agent': 'SlimManager' }, timeout }, (res) => {
        res.resume();
        const m = /\/releases\/tag\/([^/?#]+)$/.exec(String(res.headers.location || ''));
        resolve(m && parseVersion(m[1]) ? parseVersion(m[1]).join('.') : null);
      });
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(null));
      req.end();
    } catch {
      resolve(null);
    }
  });
}

class Updates {
  /** @param {{version: string, latest?: () => Promise<string|null>, now?: () => number, url?: string}} o */
  constructor({ version, latest = fetchLatest, now = Date.now, url = downloadUrl() }) {
    this.version = version;
    this.latest = latest;
    this.now = now;
    this.url = url;
    this.found = null; // neueste bekannte Version
    this.nextAt = 0;
    this.later = ''; // "Später" für diese Version (bis SlimManager neu startet)
    this.running = null;
  }
  state(ok = this.found !== null) {
    const available = isNewer(this.found, this.version);
    return { ok, available, current: this.version, latest: this.found, url: available ? this.url : '', dismissed: available && this.later === this.found };
  }
  /** Prüfen (höchstens alle 6 Stunden; force = "Jetzt prüfen") */
  check(force = false) {
    if (this.running) return this.running;
    if (!force && this.now() < this.nextAt) return Promise.resolve(this.state());
    this.running = Promise.resolve()
      .then(() => this.latest())
      .catch(() => null)
      .then((v) => {
        if (v) this.found = v;
        this.nextAt = this.now() + (v ? OK_MS : FAIL_MS);
        this.running = null;
        return this.state(!!v);
      });
    return this.running;
  }
  dismiss() {
    this.later = this.found || '';
    return this.state();
  }
}

module.exports = { Updates, fetchLatest, isNewer, parseVersion, downloadUrl };
