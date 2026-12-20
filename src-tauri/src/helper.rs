//! Windows-Helfer – nativ statt PowerShell.
//!
//! Dieselbe Programmdatei wie SlimManager, nur mit anderer Aufgabe (`SlimManager.exe --slim-helper`).
//! Ersetzt die früheren PowerShell-Helfer (je ~70–100 MB RAM, langsamer Start, WMI-Abfragen) durch ein paar
//! Systemaufrufe: braucht ~2–4 MB Arbeitsspeicher und praktisch keine CPU.
//!
//! Befehle über stdin (eine Zeile je Befehl):
//!   Messen (Antwort ohne Nummer):
//!     P            → Prozessliste "pid \t name \t cpu-ms \t workingset \t basis-prio \t fenster(0/1) \t eltern-pid \t sitzung \t datei",
//!                    dann "END" (Sitzung 0 = Windows-Dienste/Treiber – werden nie eingefroren)
//!     G            → "GPU <auslastung> <grafikspeicher-bytes> <pid=%,pid=%…>" (Leistungsindikatoren, ohne WMI)
//!     I <datei>    → "ICON <png-base64>"
//!     N            → "NET <empfangen> <gesendet>" (Bytes seit Start, alle echten Netzwerk-Adapter)
//!     M            → "MEM <gesamt> <frei> <auslagerung-gesamt> <auslagerung-belegt>"
//!     D            → "DISKS <json>"
//!     B            → "BAT <hat-akku 0/1> <prozent> <lädt 0/1> <netzteil 0/1>"
//!   Eingreifen (Antwort "<nr> <1|0> [daten]"):
//!     <nr> S|R <pid>        einfrieren / auftauen
//!     <nr> T <pid>          Arbeitsspeicher freigeben
//!     <nr> A <pid> <maske>  CPU-Kerne beschränken · <nr> AR <pid> zurück
//!     <nr> E <pid>          Effizienzmodus (EcoQoS + Priorität "Leerlauf", wie im Task-Manager) – dazu niedriger Vorrang
//!                           bei Arbeitsspeicher, Festplatte und Grafikkarte
//!     <nr> HQ <pid>         Fürs Spiel: höchste Dienstgüte (die schnellen Kerne) + Vorrang auf der Grafikkarte
//!     <nr> ER <pid>         beides zurück
//!     <nr> PS               Arbeitsspeicher-Cache ("Standby-Liste") leeren – nur mit Admin-Rechten
//!     <nr> U <befehl>       Rückweg-Befehl merken (z. B. powercfg) · <nr> UC vergessen
//!     <nr> RA               alles zurück · <nr> PING
//!     <nr> ADM              läuft der Helfer mit Admin-Rechten?
//!     <nr> SV               laufende Dienste als JSON
//!     <nr> X <parameter>    sich selbst mit Admin-Rechten starten (Windows fragt nach)
//! Schließt sich stdin (SlimManager beendet oder abgestürzt), wird alles zurückgesetzt.
//!
//! Zweite Aufgabe: `--slim-svc <eltern-pid> <merkdatei>` (läuft mit Admin-Rechten) hält die Dienste aus
//! `<merkdatei>.list` an, hält sie angehalten (startet Windows einen neu, wird er wieder angehalten) und startet sie
//! wieder, sobald `<merkdatei>` erscheint oder SlimManager weg ist. Nach einem Neustart des PCs laufen sie
//! ohnehin wieder normal – an der Dienst-Einrichtung wird nichts dauerhaft verändert.

use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::fmt::Write as _;
use std::io::{BufRead, Write};
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_MORE_DATA, FILETIME, HANDLE, HWND, INVALID_HANDLE_VALUE, LPARAM, LUID, WAIT_TIMEOUT};
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows_sys::Win32::Graphics::Gdi::{CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS};
use windows_sys::Win32::NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2};
use windows_sys::Win32::Security::{AdjustTokenPrivileges, GetTokenInformation, LookupPrivilegeValueW, TokenElevation, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES, TOKEN_ELEVATION, TOKEN_PRIVILEGES, TOKEN_QUERY};
use windows_sys::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW};
use windows_sys::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows_sys::Win32::System::Performance::{PdhAddEnglishCounterW, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_FMT_LARGE, PDH_MORE_DATA};
use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows_sys::Win32::System::ProcessStatus::{K32EmptyWorkingSet, K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
use windows_sys::Win32::System::Services::{
    CloseServiceHandle, ControlService, EnumServicesStatusExW, OpenSCManagerW, OpenServiceW, QueryServiceConfigW, QueryServiceStatusEx, StartServiceW, ENUM_SERVICE_STATUS_PROCESSW, QUERY_SERVICE_CONFIGW, SC_ENUM_PROCESS_INFO, SC_MANAGER_CONNECT,
    SC_MANAGER_ENUMERATE_SERVICE, SC_STATUS_PROCESS_INFO, SERVICE_ACTIVE, SERVICE_CONTROL_STOP, SERVICE_QUERY_CONFIG, SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_START, SERVICE_STATUS, SERVICE_STATUS_PROCESS, SERVICE_STOP, SERVICE_STOPPED, SERVICE_WIN32,
};
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetPriorityClass, GetProcessAffinityMask, GetProcessTimes, OpenProcess, OpenProcessToken, ProcessPowerThrottling, QueryFullProcessImageNameW, SetPriorityClass, SetProcessAffinityMask, SetProcessInformation, WaitForSingleObject,
    IDLE_PRIORITY_CLASS, PROCESS_POWER_THROTTLING_CURRENT_VERSION, PROCESS_POWER_THROTTLING_EXECUTION_SPEED, PROCESS_POWER_THROTTLING_STATE, PROCESS_QUERY_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_INFORMATION, PROCESS_SET_QUOTA, PROCESS_SUSPEND_RESUME,
    PROCESS_SYNCHRONIZE,
};
use windows_sys::Win32::UI::Shell::{SHGetFileInfoW, ShellExecuteExW, SHELLEXECUTEINFOW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
use windows_sys::Win32::UI::WindowsAndMessaging::{DestroyIcon, EnumWindows, GetIconInfo, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible, PeekMessageW, GW_OWNER, ICONINFO, MSG, PM_NOREMOVE};

#[link(name = "ntdll")]
extern "system" {
    fn NtSuspendProcess(h: HANDLE) -> i32;
    fn NtResumeProcess(h: HANDLE) -> i32;
    fn NtQuerySystemInformation(class: u32, info: *mut c_void, len: u32, ret: *mut u32) -> i32;
    fn NtSetInformationProcess(h: HANDLE, class: u32, info: *const c_void, len: u32) -> i32;
    fn NtSetSystemInformation(class: u32, info: *const c_void, len: u32) -> i32;
}
#[link(name = "gdi32")]
extern "system" {
    fn D3DKMTSetProcessSchedulingPriorityClass(h: HANDLE, prio: i32) -> i32;
    fn D3DKMTGetProcessSchedulingPriorityClass(h: HANDLE, prio: *mut i32) -> i32;
}
/// Prozess-Einstellung über ntdll setzen (33 = Festplatten-Vorrang, 39 = Arbeitsspeicher-Vorrang)
fn set_nt(h: HANDLE, class: u32, value: u32) -> bool {
    unsafe { NtSetInformationProcess(h, class, &value as *const u32 as *const c_void, 4) == 0 }
}
const IO_PRIORITY: u32 = 33;
const PAGE_PRIORITY: u32 = 39;

// ------------------------------------------------------------------ kleine Werkzeuge
fn wide(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s).encode_wide().chain(Some(0)).collect()
}
fn from_wide(buf: &[u16]) -> String {
    let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..n])
}
unsafe fn from_pwstr(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    let mut n = 0;
    while *p.add(n) != 0 {
        n += 1;
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
}
fn json_str(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => {
                let _ = write!(o, "\\u{:04x}", c as u32);
            }
            c => o.push(c),
        }
    }
    o.push('"');
    o
}
fn ft(f: &FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}
/// Prozess öffnen; der Griff wird beim Verlassen automatisch geschlossen
struct Proc(HANDLE);
impl Proc {
    fn open(pid: u32, access: u32) -> Option<Proc> {
        if pid <= 4 {
            return None;
        }
        let h = unsafe { OpenProcess(access, 0, pid) };
        if h.is_null() {
            None
        } else {
            Some(Proc(h))
        }
    }
}
impl Drop for Proc {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

/// Läuft dieser Prozess mit Admin-Rechten?
pub fn is_elevated() -> bool {
    unsafe {
        let mut tok: HANDLE = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut tok) == 0 {
            return false;
        }
        let mut e: TOKEN_ELEVATION = zeroed();
        let mut ret = 0u32;
        let ok = GetTokenInformation(tok, TokenElevation, &mut e as *mut _ as *mut c_void, size_of::<TOKEN_ELEVATION>() as u32, &mut ret) != 0;
        CloseHandle(tok);
        ok && e.TokenIsElevated != 0
    }
}

/// Recht einschalten (nur mit Admin-Rechten vorhanden): SeDebugPrivilege = auch Prozesse anderer Benutzer/des Systems
/// anfassen, SeProfileSingleProcessPrivilege = Arbeitsspeicher-Cache leeren
fn enable_privilege(which: &str) {
    unsafe {
        let mut tok: HANDLE = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut tok) == 0 {
            return;
        }
        let mut luid: LUID = zeroed();
        let name = wide(which);
        if LookupPrivilegeValueW(null(), name.as_ptr(), &mut luid) != 0 {
            let tp = TOKEN_PRIVILEGES { PrivilegeCount: 1, Privileges: [LUID_AND_ATTRIBUTES { Luid: luid, Attributes: SE_PRIVILEGE_ENABLED }] };
            AdjustTokenPrivileges(tok, 0, &tp, 0, null_mut(), null_mut());
        }
        CloseHandle(tok);
    }
}

/// Programm mit Admin-Rechten starten (Windows zeigt die Nachfrage). true = gestartet.
pub fn run_elevated(exe: &str, params: &str) -> bool {
    let verb = wide("runas");
    let file = wide(exe);
    let par = wide(params);
    unsafe {
        let mut info: SHELLEXECUTEINFOW = zeroed();
        info.cbSize = size_of::<SHELLEXECUTEINFOW>() as u32;
        info.lpVerb = verb.as_ptr();
        info.lpFile = file.as_ptr();
        info.lpParameters = par.as_ptr();
        info.nShow = 0; // unsichtbar
        ShellExecuteExW(&mut info) != 0
    }
}

// ------------------------------------------------------------------ Prozessliste
/// Prozesse mit sichtbarem Hauptfenster (wie "Apps" im Task-Manager)
fn window_pids() -> HashSet<u32> {
    unsafe extern "system" fn cb(hwnd: HWND, lp: LPARAM) -> i32 {
        let set = &mut *(lp as *mut HashSet<u32>);
        if IsWindowVisible(hwnd) != 0 && GetWindow(hwnd, GW_OWNER).is_null() && GetWindowTextLengthW(hwnd) > 0 {
            // "Versteckte" Fenster (z. B. pausierte Store-Apps) zählen nicht
            let mut cloaked: u32 = 0;
            let hr = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as _, &mut cloaked as *mut u32 as *mut c_void, 4);
            if hr != 0 || cloaked == 0 {
                let mut pid = 0u32;
                GetWindowThreadProcessId(hwnd, &mut pid);
                if pid != 0 {
                    set.insert(pid);
                }
            }
        }
        1
    }
    let mut set = HashSet::new();
    unsafe { EnumWindows(Some(cb), &mut set as *mut HashSet<u32> as LPARAM) };
    set
}

struct Sampler {
    /// pid → (Startzeit, Datei) – Pfade nur einmal pro Prozess abfragen
    paths: HashMap<u32, (u64, String)>,
    gpu: Option<Gpu>,
}

impl Sampler {
    fn processes(&mut self) -> String {
        let wins = window_pids();
        let mut out = String::with_capacity(64 * 1024);
        let mut seen = HashSet::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return out;
            }
            let mut e: PROCESSENTRY32W = zeroed();
            e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snap, &mut e) != 0;
            while more {
                let pid = e.th32ProcessID;
                seen.insert(pid);
                let mut name = from_wide(&e.szExeFile);
                if pid == 0 {
                    name = "Idle".into();
                } else if name.to_ascii_lowercase().ends_with(".exe") {
                    name.truncate(name.len() - 4);
                }
                let (cpu, ws, file) = self.query(pid);
                // Sitzung: 0 = Dienste/Treiber (unbekannt → ebenfalls 0, also geschützt)
                let mut session = 0u32;
                if pid > 4 {
                    ProcessIdToSessionId(pid, &mut session);
                }
                let _ = writeln!(out, "{pid}\t{name}\t{cpu}\t{ws}\t{}\t{}\t{}\t{session}\t{file}", e.pcPriClassBase, wins.contains(&pid) as u8, e.th32ParentProcessID);
                more = Process32NextW(snap, &mut e) != 0;
            }
            CloseHandle(snap);
        }
        self.paths.retain(|k, _| seen.contains(k));
        out
    }

    /// Rechenzeit (ms), Arbeitsspeicher und Datei – mit minimalen Rechten, klappt auch bei fremden Prozessen
    fn query(&mut self, pid: u32) -> (u64, usize, String) {
        let Some(p) = Proc::open(pid, PROCESS_QUERY_LIMITED_INFORMATION) else {
            return (0, 0, self.paths.get(&pid).map(|x| x.1.clone()).unwrap_or_default());
        };
        unsafe {
            let (mut c, mut x, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = (zeroed(), zeroed(), zeroed(), zeroed());
            let (cpu, created) = if GetProcessTimes(p.0, &mut c, &mut x, &mut k, &mut u) != 0 { ((ft(&k) + ft(&u)) / 10_000, ft(&c)) } else { (0, 0) };
            let mut m: PROCESS_MEMORY_COUNTERS = zeroed();
            m.cb = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
            let ws = if K32GetProcessMemoryInfo(p.0, &mut m, m.cb) != 0 { m.WorkingSetSize } else { 0 };
            let file = match self.paths.get(&pid) {
                Some((t, f)) if *t == created => f.clone(),
                _ => {
                    let mut buf = [0u16; 1024];
                    let mut size = buf.len() as u32;
                    let f = if QueryFullProcessImageNameW(p.0, 0, buf.as_mut_ptr(), &mut size) != 0 { String::from_utf16_lossy(&buf[..size as usize]) } else { String::new() };
                    self.paths.insert(pid, (created, f.clone()));
                    f
                }
            };
            (cpu, ws, file)
        }
    }
}

// ------------------------------------------------------------------ Grafikkarte (Leistungsindikatoren)
struct Gpu {
    eng: *mut c_void,
    mem: *mut c_void,
    query: *mut c_void,
}

impl Gpu {
    fn open() -> Option<Gpu> {
        unsafe {
            let mut q = zeroed();
            if PdhOpenQueryW(null(), 0, &mut q) != 0 {
                return None;
            }
            let (mut eng, mut mem) = (zeroed(), zeroed());
            let a = wide("\\GPU Engine(*engtype_3D)\\Utilization Percentage");
            let b = wide("\\GPU Adapter Memory(*)\\Dedicated Usage");
            if PdhAddEnglishCounterW(q, a.as_ptr(), 0, &mut eng) != 0 {
                return None;
            }
            PdhAddEnglishCounterW(q, b.as_ptr(), 0, &mut mem);
            PdhCollectQueryData(q);
            Some(Gpu { eng: eng as *mut c_void, mem: mem as *mut c_void, query: q as *mut c_void })
        }
    }

    /// Alle Werte eines Zählers mit Platzhalter (Name, Wert)
    unsafe fn items(counter: *mut c_void, fmt: u32) -> Vec<(String, f64)> {
        let mut size = 0u32;
        let mut count = 0u32;
        let r = PdhGetFormattedCounterArrayW(counter as _, fmt as _, &mut size, &mut count, null_mut());
        if r as u32 != PDH_MORE_DATA as u32 || size == 0 {
            return vec![];
        }
        let mut buf = vec![0u64; size as usize / 8 + 1];
        let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
        if PdhGetFormattedCounterArrayW(counter as _, fmt as _, &mut size, &mut count, items) != 0 {
            return vec![];
        }
        (0..count as usize)
            .map(|i| {
                let it = &*items.add(i);
                let v = if fmt == PDH_FMT_LARGE as u32 { it.FmtValue.Anonymous.largeValue as f64 } else { it.FmtValue.Anonymous.doubleValue };
                (from_pwstr(it.szName), v)
            })
            .collect()
    }

    fn read(&self) -> String {
        unsafe {
            PdhCollectQueryData(self.query as _);
            let mut per: HashMap<u32, f64> = HashMap::new();
            let mut total = 0f64;
            for (name, v) in Self::items(self.eng, PDH_FMT_DOUBLE as u32) {
                total += v;
                if v > 0.0 {
                    if let Some(pid) = name.strip_prefix("pid_").and_then(|r| r.split('_').next()).and_then(|s| s.parse::<u32>().ok()) {
                        *per.entry(pid).or_default() += v;
                    }
                }
            }
            let mem = Self::items(self.mem, PDH_FMT_LARGE as u32).into_iter().map(|x| x.1).fold(0f64, f64::max);
            let parts: Vec<String> = per.iter().map(|(p, v)| format!("{p}={}", v.round().min(100.0) as u32)).collect();
            format!("GPU {} {} {}", total.round().min(100.0) as u32, mem as u64, parts.join(","))
        }
    }
}

// ------------------------------------------------------------------ Netzwerk, Speicher, Laufwerke, Akku
fn net() -> String {
    unsafe {
        let mut t: *mut MIB_IF_TABLE2 = null_mut();
        if GetIfTable2(&mut t) != 0 || t.is_null() {
            return "NET".into();
        }
        let rows = std::slice::from_raw_parts((*t).Table.as_ptr(), (*t).NumEntries as usize);
        let (mut rx, mut tx) = (0u64, 0u64);
        for r in rows {
            // Nur echte Adapter (keine Filter-Schichten, die dieselben Daten noch einmal zählen), kein Loopback
            let flags = r.InterfaceAndOperStatusFlags._bitfield;
            if flags & 1 == 1 && flags & 2 == 0 && r.Type != 24 {
                rx += r.InOctets;
                tx += r.OutOctets;
            }
        }
        FreeMibTable(t as *const c_void);
        format!("NET {rx} {tx}")
    }
}

fn mem() -> String {
    unsafe {
        let mut m: MEMORYSTATUSEX = zeroed();
        m.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
        GlobalMemoryStatusEx(&mut m);
        // Auslagerungsdateien: SystemPageFileInformation (18) – Größe/Belegung in Seiten zu 4 KB
        let (mut st, mut su) = (0u64, 0u64);
        let mut buf = vec![0u64; 512];
        let mut ret = 0u32;
        if NtQuerySystemInformation(18, buf.as_mut_ptr() as *mut c_void, (buf.len() * 8) as u32, &mut ret) == 0 && ret > 0 {
            let base = buf.as_ptr() as *const u8;
            let mut off = 0usize;
            loop {
                let next = *(base.add(off) as *const u32) as usize;
                let total = *(base.add(off + 4) as *const u32) as u64;
                let used = *(base.add(off + 8) as *const u32) as u64;
                st += total * 4096;
                su += used * 4096;
                if next == 0 || off + next >= ret as usize {
                    break;
                }
                off += next;
            }
        }
        format!("MEM {} {} {st} {su}", m.ullTotalPhys, m.ullAvailPhys)
    }
}

fn disks() -> String {
    let mut buf = [0u16; 512];
    let n = unsafe { GetLogicalDriveStringsW(buf.len() as u32, buf.as_mut_ptr()) } as usize;
    let mut items = vec![];
    for root in buf[..n.min(buf.len())].split(|&c| c == 0).filter(|s| !s.is_empty()) {
        let mut w: Vec<u16> = root.to_vec();
        w.push(0);
        if unsafe { GetDriveTypeW(w.as_ptr()) } != 3 {
            continue; // nur feste Laufwerke
        }
        let (mut free, mut total, mut tfree) = (0u64, 0u64, 0u64);
        if unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut free, &mut total, &mut tfree) } != 0 && total > 0 {
            let mount = String::from_utf16_lossy(root).trim_end_matches('\\').to_string();
            items.push(format!("{{\"mount\":{},\"size\":{total},\"used\":{}}}", json_str(&mount), total - tfree));
        }
    }
    format!("DISKS [{}]", items.join(","))
}

fn battery() -> String {
    let mut s: SYSTEM_POWER_STATUS = unsafe { zeroed() };
    if unsafe { GetSystemPowerStatus(&mut s) } == 0 || s.BatteryFlag == 128 || s.BatteryFlag == 255 || s.BatteryLifePercent > 100 {
        return "BAT 0 0 0 0".into();
    }
    format!("BAT 1 {} {} {}", s.BatteryLifePercent, (s.BatteryFlag & 8 != 0) as u8, (s.ACLineStatus == 1) as u8)
}

// ------------------------------------------------------------------ Programm-Symbole (PNG, ohne Zusatz-Bibliothek)
fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &b in data {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}
fn png(w: u32, h: u32, rgba: &[u8]) -> Vec<u8> {
    let mut raw = Vec::with_capacity((w as usize * 4 + 1) * h as usize);
    for y in 0..h as usize {
        raw.push(0);
        raw.extend_from_slice(&rgba[y * w as usize * 4..(y + 1) * w as usize * 4]);
    }
    // zlib ohne Kompression ("stored") – Symbole sind klein
    let mut z = vec![0x78, 0x01];
    let chunks: Vec<&[u8]> = raw.chunks(65535).collect();
    for (i, c) in chunks.iter().enumerate() {
        z.push((i + 1 == chunks.len()) as u8);
        let n = c.len() as u16;
        z.extend_from_slice(&n.to_le_bytes());
        z.extend_from_slice(&(!n).to_le_bytes());
        z.extend_from_slice(c);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &x in &raw {
        a = (a + x as u32) % 65521;
        b = (b + a) % 65521;
    }
    z.extend_from_slice(&((b << 16) | a).to_be_bytes());
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut chunk = |kind: &[u8], data: &[u8]| {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let mut body = kind.to_vec();
        body.extend_from_slice(data);
        out.extend_from_slice(&body);
        out.extend_from_slice(&crc32(&body).to_be_bytes());
    };
    let mut ihdr = vec![];
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(b"IHDR", &ihdr);
    chunk(b"IDAT", &z);
    chunk(b"IEND", &[]);
    out
}
fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut o = String::with_capacity(data.len() * 4 / 3 + 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        o.push(T[(n >> 18) as usize & 63] as char);
        o.push(T[(n >> 12) as usize & 63] as char);
        o.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        o.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    o
}
/// 32-Bit-Pixel eines Bitmaps (oben nach unten, BGRA)
unsafe fn bitmap_pixels(hbm: *mut c_void) -> Option<(u32, u32, Vec<u8>)> {
    let mut bm: BITMAP = zeroed();
    if hbm.is_null() || GetObjectW(hbm as _, size_of::<BITMAP>() as i32, &mut bm as *mut BITMAP as *mut c_void) == 0 {
        return None;
    }
    let (w, h) = (bm.bmWidth as u32, bm.bmHeight.unsigned_abs());
    if w == 0 || h == 0 || w > 256 || h > 256 {
        return None;
    }
    let mut info: BITMAPINFO = zeroed();
    info.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w as i32, biHeight: -(h as i32), biPlanes: 1, biBitCount: 32, biCompression: BI_RGB as _, ..zeroed() };
    let mut px = vec![0u8; (w * h * 4) as usize];
    let dc = CreateCompatibleDC(null_mut());
    let lines = GetDIBits(dc, hbm as _, 0, h, px.as_mut_ptr() as *mut c_void, &mut info, DIB_RGB_COLORS as _);
    DeleteDC(dc);
    if lines == 0 {
        None
    } else {
        Some((w, h, px))
    }
}
fn icon(path: &str) -> String {
    unsafe {
        let p = wide(path);
        let mut sfi: SHFILEINFOW = zeroed();
        if SHGetFileInfoW(p.as_ptr(), 0, &mut sfi, size_of::<SHFILEINFOW>() as u32, SHGFI_ICON | SHGFI_LARGEICON) == 0 || sfi.hIcon.is_null() {
            return "ICON ".into();
        }
        let mut ii: ICONINFO = zeroed();
        let mut res = String::from("ICON ");
        if GetIconInfo(sfi.hIcon, &mut ii) != 0 {
            if let Some((w, h, mut px)) = bitmap_pixels(ii.hbmColor as _) {
                let has_alpha = px.chunks(4).any(|c| c[3] != 0);
                let mask = if has_alpha { None } else { bitmap_pixels(ii.hbmMask as _) };
                for (i, c) in px.chunks_mut(4).enumerate() {
                    c.swap(0, 2); // BGRA → RGBA
                    if !has_alpha {
                        // Alte Symbole ohne Alpha: weiße Maske = durchsichtig
                        let transparent = mask.as_ref().map(|m| m.2.get(i * 4).copied().unwrap_or(0) > 127).unwrap_or(false);
                        c[3] = if transparent { 0 } else { 255 };
                    }
                }
                res.push_str(&base64(&png(w, h, &px)));
            }
            if !ii.hbmColor.is_null() {
                DeleteObject(ii.hbmColor as _);
            }
            if !ii.hbmMask.is_null() {
                DeleteObject(ii.hbmMask as _);
            }
        }
        DestroyIcon(sfi.hIcon);
        res
    }
}

// ------------------------------------------------------------------ Dienste
unsafe fn service_config(scm: *mut c_void, name: *const u16) -> (String, u32) {
    let h = OpenServiceW(scm as _, name, SERVICE_QUERY_CONFIG);
    if h.is_null() {
        return (String::new(), 0);
    }
    let mut need = 0u32;
    QueryServiceConfigW(h, null_mut(), 0, &mut need);
    let mut res = (String::new(), 0);
    if need > 0 {
        let mut buf = vec![0u64; need as usize / 8 + 1];
        let cfg = buf.as_mut_ptr() as *mut QUERY_SERVICE_CONFIGW;
        if QueryServiceConfigW(h, cfg, (buf.len() * 8) as u32, &mut need) != 0 {
            res = (from_pwstr((*cfg).lpBinaryPathName), (*cfg).dwStartType);
        }
    }
    CloseServiceHandle(h);
    res
}

/// Laufende Dienste: [{"name","display","pid","start","path"}]
fn list_services() -> String {
    unsafe {
        let scm = OpenSCManagerW(null(), null(), SC_MANAGER_CONNECT | SC_MANAGER_ENUMERATE_SERVICE);
        if scm.is_null() {
            return "[]".into();
        }
        let mut out = vec![];
        let mut resume = 0u32;
        let mut buf = vec![0u64; 64 * 1024 / 8];
        loop {
            let (mut need, mut count) = (0u32, 0u32);
            let ok = EnumServicesStatusExW(scm, SC_ENUM_PROCESS_INFO, SERVICE_WIN32, SERVICE_ACTIVE, buf.as_mut_ptr() as *mut u8, (buf.len() * 8) as u32, &mut need, &mut count, &mut resume, null()) != 0;
            let more = !ok && GetLastError() == ERROR_MORE_DATA;
            let items = std::slice::from_raw_parts(buf.as_ptr() as *const ENUM_SERVICE_STATUS_PROCESSW, count as usize);
            for it in items {
                let (path, start) = service_config(scm as _, it.lpServiceName);
                out.push(format!(
                    "{{\"name\":{},\"display\":{},\"pid\":{},\"start\":{start},\"path\":{}}}",
                    json_str(&from_pwstr(it.lpServiceName)),
                    json_str(&from_pwstr(it.lpDisplayName)),
                    it.ServiceStatusProcess.dwProcessId,
                    json_str(&path)
                ));
            }
            if !more {
                break;
            }
            if count == 0 {
                buf = vec![0u64; need as usize / 8 + 1];
            }
        }
        CloseServiceHandle(scm);
        format!("[{}]", out.join(","))
    }
}

unsafe fn service_state(h: *mut c_void) -> u32 {
    let mut s: SERVICE_STATUS_PROCESS = zeroed();
    let mut need = 0u32;
    if QueryServiceStatusEx(h as _, SC_STATUS_PROCESS_INFO, &mut s as *mut _ as *mut u8, size_of::<SERVICE_STATUS_PROCESS>() as u32, &mut need) == 0 {
        return 0;
    }
    s.dwCurrentState
}

/// Dienst anhalten und kurz warten. true = er läuft jetzt nicht mehr.
unsafe fn stop_service(scm: *mut c_void, name: &str) -> bool {
    let n = wide(name);
    let h = OpenServiceW(scm as _, n.as_ptr(), SERVICE_STOP | SERVICE_QUERY_STATUS);
    if h.is_null() {
        return false;
    }
    let mut ok = false;
    if service_state(h as _) == SERVICE_RUNNING {
        let mut st: SERVICE_STATUS = zeroed();
        if ControlService(h, SERVICE_CONTROL_STOP, &mut st) != 0 {
            let t = Instant::now();
            while t.elapsed() < Duration::from_secs(4) {
                if service_state(h as _) == SERVICE_STOPPED {
                    ok = true;
                    break;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
        }
    }
    CloseServiceHandle(h);
    ok
}
unsafe fn start_service(scm: *mut c_void, name: &str) {
    let n = wide(name);
    let h = OpenServiceW(scm as _, n.as_ptr(), SERVICE_START);
    if !h.is_null() {
        StartServiceW(h, 0, null());
        CloseServiceHandle(h);
    }
}
fn alive(pid: u32) -> bool {
    match Proc::open(pid, PROCESS_SYNCHRONIZE) {
        Some(p) => unsafe { WaitForSingleObject(p.0, 0) == WAIT_TIMEOUT },
        None => false,
    }
}

/// Admin-Teil: Dienste anhalten, angehalten halten, danach wieder starten
pub fn run_services(parent: u32, flag: &str) {
    let list = std::fs::read_to_string(format!("{flag}.list")).unwrap_or_default();
    let names: Vec<String> = list.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty() && l.len() < 200).collect();
    unsafe {
        let scm = OpenSCManagerW(null(), null(), SC_MANAGER_CONNECT);
        if scm.is_null() {
            let _ = std::fs::write(format!("{flag}.ok"), "");
            return;
        }
        let stopped: Vec<String> = names.iter().filter(|n| stop_service(scm as _, n)).cloned().collect();
        let _ = std::fs::write(format!("{flag}.ok"), stopped.join(","));
        let flag_path = std::path::Path::new(flag);
        let mut round = 0u32;
        while alive(parent) && !flag_path.exists() {
            std::thread::sleep(Duration::from_secs(2));
            round += 1;
            // "Gesperrt": startet Windows einen Dienst von selbst neu, wird er wieder angehalten
            if round % 4 == 0 {
                for n in &stopped {
                    stop_service(scm as _, n);
                }
            }
        }
        for n in stopped.iter().rev() {
            start_service(scm as _, n);
        }
        CloseServiceHandle(scm);
    }
    let _ = std::fs::remove_file(flag);
    let _ = std::fs::remove_file(format!("{flag}.ok"));
    let _ = std::fs::remove_file(format!("{flag}.list"));
}

// ------------------------------------------------------------------ Eingriffe (mit Rückweg)
/// Was vor dem Effizienzmodus / der Spiel-Dienstgüte galt
struct QosOld {
    /// alte Prioritätsklasse (0 = nicht geändert)
    prio: u32,
    /// alte Grafikkarten-Priorität
    gpu: i32,
    /// Speicher-/Festplatten-Vorrang gesenkt?
    low: bool,
}

#[derive(Default)]
struct Tweaks {
    frozen: HashSet<u32>,
    affinity: HashMap<u32, usize>,
    eco: HashMap<u32, QosOld>,
    undo: Vec<String>,
}

fn throttle(h: HANDLE, control: u32, state: u32) -> bool {
    let s = PROCESS_POWER_THROTTLING_STATE { Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION, ControlMask: control, StateMask: state };
    unsafe { SetProcessInformation(h, ProcessPowerThrottling, &s as *const _ as *const c_void, size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32) != 0 }
}

impl Tweaks {
    fn suspend(&mut self, pid: u32, on: bool) -> bool {
        if on && self.frozen.contains(&pid) || !on && !self.frozen.contains(&pid) {
            return true;
        }
        let ok = Proc::open(pid, PROCESS_SUSPEND_RESUME).map(|p| unsafe { if on { NtSuspendProcess(p.0) } else { NtResumeProcess(p.0) } } == 0).unwrap_or(false);
        if on && ok {
            self.frozen.insert(pid);
        } else if !on {
            self.frozen.remove(&pid);
        }
        ok
    }
    fn trim(pid: u32) -> bool {
        Proc::open(pid, PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA).map(|p| unsafe { K32EmptyWorkingSet(p.0) } != 0).unwrap_or(false)
    }
    fn set_affinity(&mut self, pid: u32, mask: Option<usize>) -> bool {
        let Some(p) = Proc::open(pid, PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION) else {
            if mask.is_none() {
                self.affinity.remove(&pid);
            }
            return mask.is_none();
        };
        unsafe {
            match mask {
                Some(m) => {
                    let (mut pm, mut sm) = (0usize, 0usize);
                    if GetProcessAffinityMask(p.0, &mut pm, &mut sm) == 0 || m & sm == 0 {
                        return false;
                    }
                    self.affinity.entry(pid).or_insert(pm);
                    SetProcessAffinityMask(p.0, m & sm) != 0
                }
                None => match self.affinity.remove(&pid) {
                    Some(old) => SetProcessAffinityMask(p.0, old) != 0,
                    None => true,
                },
            }
        }
    }
    /// Effizienzmodus (eco = true) bzw. alles fürs Spiel (eco = false)
    fn qos(&mut self, pid: u32, eco: bool) -> bool {
        let Some(p) = Proc::open(pid, PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION) else { return false };
        unsafe {
            let old = GetPriorityClass(p.0);
            let mut gpu_old = 2i32; // "normal"
            D3DKMTGetProcessSchedulingPriorityClass(p.0, &mut gpu_old);
            if !throttle(p.0, PROCESS_POWER_THROTTLING_EXECUTION_SPEED, if eco { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 }) {
                return false;
            }
            if eco {
                SetPriorityClass(p.0, IDLE_PRIORITY_CLASS);
                // Arbeitsspeicher: wird zuerst ausgelagert · Festplatte: kommt zuletzt dran · Grafikkarte: unter "normal"
                set_nt(p.0, PAGE_PRIORITY, 2);
                set_nt(p.0, IO_PRIORITY, 0);
                D3DKMTSetProcessSchedulingPriorityClass(p.0, 1);
            } else {
                D3DKMTSetProcessSchedulingPriorityClass(p.0, 4); // Spiel: "hoch" auf der Grafikkarte
            }
            self.eco.entry(pid).or_insert(QosOld { prio: if eco { old } else { 0 }, gpu: gpu_old, low: eco });
            true
        }
    }
    fn qos_reset(&mut self, pid: u32) -> bool {
        let Some(old) = self.eco.remove(&pid) else { return true };
        let Some(p) = Proc::open(pid, PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION) else { return true };
        unsafe {
            throttle(p.0, 0, 0); // wieder Windows entscheiden lassen
            if old.prio != 0 {
                SetPriorityClass(p.0, old.prio);
            }
            if old.low {
                set_nt(p.0, PAGE_PRIORITY, 5);
                set_nt(p.0, IO_PRIORITY, 2);
            }
            D3DKMTSetProcessSchedulingPriorityClass(p.0, old.gpu);
        }
        true
    }
    fn restore_all(&mut self) {
        for pid in self.frozen.clone() {
            self.suspend(pid, false);
        }
        for pid in self.affinity.keys().copied().collect::<Vec<_>>() {
            self.set_affinity(pid, None);
        }
        for pid in self.eco.keys().copied().collect::<Vec<_>>() {
            self.qos_reset(pid);
        }
        for c in self.undo.drain(..).rev().collect::<Vec<_>>() {
            run_hidden(&c);
        }
    }
}

/// Rückweg-Befehl (z. B. "powercfg /setactive …") ohne Fenster ausführen
fn run_hidden(cmd: &str) {
    use std::os::windows::process::CommandExt;
    let mut parts = cmd.split(' ');
    if let Some(prog) = parts.next() {
        if prog.eq_ignore_ascii_case("powercfg") || prog.eq_ignore_ascii_case("reg") {
            let _ = std::process::Command::new(prog).args(parts).creation_flags(0x0800_0000).status();
        }
    }
}

// ------------------------------------------------------------------ Hauptschleife
pub fn run_helper() {
    unsafe {
        CoInitializeEx(null(), COINIT_APARTMENTTHREADED as _);
        // Windows zeigt beim Start eines Fenster-Programms kurz die "Arbeitet"-Maus – sofort beenden
        let mut msg: MSG = zeroed();
        PeekMessageW(&mut msg, null_mut(), 0, 0, PM_NOREMOVE);
    }
    let admin = is_elevated();
    if admin {
        enable_privilege("SeDebugPrivilege");
        enable_privilege("SeProfileSingleProcessPrivilege");
    }
    let exe = std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let mut sampler = Sampler { paths: HashMap::new(), gpu: None };
    let mut tw = Tweaks::default();
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut line = String::new();
    let mut input = stdin.lock();
    loop {
        line.clear();
        match input.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let l = line.trim_end_matches(['\r', '\n']);
        let reply = match l.split_once(' ').map(|(a, b)| (a, b)).unwrap_or((l, "")) {
            ("P", _) => sampler.processes() + "END",
            ("G", _) => {
                if sampler.gpu.is_none() {
                    sampler.gpu = Gpu::open();
                }
                sampler.gpu.as_ref().map(|g| g.read()).unwrap_or_else(|| "GPU 0 0 ".into())
            }
            ("I", path) => icon(path),
            ("N", _) => net(),
            ("M", _) => mem(),
            ("D", _) => disks(),
            ("B", _) => battery(),
            (id, rest) if id.bytes().all(|b| b.is_ascii_digit()) && !id.is_empty() => {
                let (cmd, arg) = rest.split_once(' ').unwrap_or((rest, ""));
                let pid = || arg.split(' ').next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
                let (ok, data) = match cmd {
                    "S" => (tw.suspend(pid(), true), String::new()),
                    "R" => (tw.suspend(pid(), false), String::new()),
                    "T" => (Tweaks::trim(pid()), String::new()),
                    "A" => {
                        let mask = arg.split(' ').nth(1).and_then(|s| s.parse::<u64>().ok()).map(|m| m as usize);
                        (mask.map(|m| tw.set_affinity(pid(), Some(m))).unwrap_or(false), String::new())
                    }
                    "AR" => (tw.set_affinity(pid(), None), String::new()),
                    "E" => (tw.qos(pid(), true), String::new()),
                    "HQ" => (tw.qos(pid(), false), String::new()),
                    "ER" => (tw.qos_reset(pid()), String::new()),
                    "U" => {
                        tw.undo.push(arg.to_string());
                        (true, String::new())
                    }
                    "UC" => {
                        tw.undo.clear();
                        (true, String::new())
                    }
                    "RA" => {
                        tw.restore_all();
                        (true, String::new())
                    }
                    "PING" => (true, String::new()),
                    // Standby-Liste leeren (SystemMemoryListInformation = 80, MemoryPurgeStandbyList = 4)
                    "PS" => (admin && unsafe { NtSetSystemInformation(80, &4u32 as *const u32 as *const c_void, 4) } == 0, String::new()),
                    "ADM" => (admin, String::new()),
                    "SV" => (true, list_services()),
                    "X" => (run_elevated(&exe, arg), String::new()),
                    _ => (false, String::new()),
                };
                if data.is_empty() {
                    format!("{id} {}", ok as u8)
                } else {
                    format!("{id} {} {data}", ok as u8)
                }
            }
            _ => continue,
        };
        let mut out = stdout.lock();
        let _ = out.write_all(reply.as_bytes());
        let _ = out.write_all(b"\n");
        let _ = out.flush();
    }
    tw.restore_all();
}
