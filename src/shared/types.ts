/** Gemeinsame Datentypen für PC-Fenster, Handy-Seite und Mini-Anzeige. */

export interface Disk {
  mount: string;
  label: string;
  size: number;
  used: number;
  pct: number | null;
}

export interface Stats {
  t: number;
  cpu: number | null;
  cores: (number | null)[];
  cpuSpeed: number | null;
  cpuTemp: number | null;
  ram: number | null;
  ramUsed: number | null;
  ramTotal: number | null;
  swap: number | null;
  swapUsed: number | null;
  gpu: number | null;
  gpuTemp: number | null;
  gpuMem: number | null;
  gpuMemUsed: number | null;
  gpuMemTotal: number | null;
  netDown: number | null;
  netUp: number | null;
  diskRead: number | null;
  diskWrite: number | null;
  disks: Disk[];
  battery: { pct: number | null; charging: boolean; plugged: boolean } | null;
  procCount: number | null;
  uptime: number;
}

export type History = Record<string, (number | null)[]>;

export interface SysInfo {
  cpu: string;
  cores: number;
  physicalCores: number | null;
  gpu: string;
  gpus: string[];
  os: string;
  host: string;
  ramTotal: number;
}

export type Kind = 'game' | 'app' | 'background' | 'system' | 'self';
export type Level = 'low' | 'below' | 'normal' | 'above' | 'high';

export interface ProcGroup {
  id: string;
  name: string;
  cpu: number;
  mem: number;
  /** GPU in % – nur unter Windows, sonst null */
  gpu?: number | null;
  count: number;
  kind: Kind;
  prio: Level;
  /** Wie viele Prozesse der App gerade eingefroren sind */
  frozen?: number;
  pids?: number[];
  path?: string;
  exe?: string;
}

export interface Proc {
  pid: number;
  ppid: number;
  name: string;
  app: string;
  cpu: number;
  mem: number;
  gpu: number | null;
  path: string;
  user: string;
  prio: Level;
  kind: Kind;
  /** vom Boost eingefroren */
  frozen?: boolean;
}

export type BoostMode = 'game' | 'focus';
/** Wie stark Boost/Fokus einschränkt */
export type BoostLevel = 'standard' | 'high' | 'extreme';
/** Maßnahme an einer App während des Boosts */
export type BoostAct = 'closed' | 'frozen' | 'eco' | 'lowered' | 'cores' | 'trimmed';
export interface BoostAffected {
  app: string;
  path: string;
  kind: string;
  acts: BoostAct[];
  n: number;
}

export interface BoostEffect {
  cpuBefore: number;
  cpuAfter: number;
  ramFreed: number | null;
}

export interface BoostState {
  active: boolean;
  mode?: BoostMode;
  level?: BoostLevel;
  eco?: number;
  /** Anzeigenamen der angehaltenen Dienste */
  serviceNames?: string[];
  /** Apps, die sich nicht einschränken ließen (meist fehlende Admin-Rechte) */
  denied?: number;
  deniedApps?: string[];
  /** Läuft SlimManager mit Admin-Rechten? (Windows; null = unbekannt) */
  admin?: boolean | null;
  /** Alles, was eingeschränkt wurde (für die Liste) */
  list?: BoostAffected[];
  app?: string;
  startedAt?: number;
  auto?: boolean;
  raised?: number;
  lowered?: number;
  closed?: number;
  frozen?: number;
  cores?: number;
  trimmed?: number;
  kept?: number;
  /** high = Höchstleistung, max = zusätzlich Kerne wach + voller Takt, quiet = Turbo aus */
  power?: 'high' | 'max' | 'quiet' | null;
  /** Spiel-Extras: capture = Hintergrund-Aufnahme aus, standby = Speicher-Cache geleert */
  extras?: string[];
  /** Dienste: Anzahl angehalten, 'asking' (wartet auf Admin), 'admin-denied' … */
  services?: number | string | null;
  raiseError?: string | null;
  changed?: number;
  effect?: BoostEffect;
}

export interface BoostSummary {
  mode?: BoostMode;
  frozen?: number;
  closed?: number;
  effect?: BoostEffect | null;
  app: string;
  durationMs: number;
  avgCpu: number | null;
  avgGpu: number | null;
  maxCpuTemp: number | null;
  maxGpuTemp: number | null;
  auto: boolean;
}

// ------------------------------------------------------------------ Aussehen & Layout
export type Skin = 'neon' | 'glass' | 'clean' | 'classic' | 'terminal' | 'sunset';
export type Bg = 'none' | 'aurora' | 'grid' | 'carbon' | 'waves' | 'nebula' | 'image';
export type Font = 'system' | 'rounded' | 'mono' | 'retro';

export interface Look {
  skin: Skin;
  accent: string;
  bg: Bg;
  bgImage: boolean;
  dim: number;
  blur: number;
  cardAlpha: number;
  radius: number;
  font: Font;
  rgb: boolean;
  anim: boolean;
  decimals: number;
}

export type WidgetType = 'metric' | 'cores' | 'procs' | 'clock' | 'net' | 'disks' | 'boost' | 'system' | 'battery' | 'text';
export type MetricId =
  | 'cpu' | 'ram' | 'gpu' | 'gpuMem' | 'cpuTemp' | 'gpuTemp' | 'netDown' | 'netUp' | 'diskRead' | 'diskWrite' | 'swap' | 'cpuSpeed' | 'battery' | 'procCount';
export type WStyle = 'ring' | 'speedo' | 'bar' | 'chart' | 'number';
export type WSize = 's' | 'w' | 't' | 'm' | 'l' | 'xl';

export interface Widget {
  id: string;
  type: WidgetType;
  size: WSize;
  metric?: MetricId;
  style?: WStyle;
  count?: number;
  title?: string;
  text?: string;
  color?: string;
}
