// Unter Windows kein zusätzliches Konsolenfenster öffnen
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    // Windows: dieselbe Programmdatei arbeitet auch als sparsamer Helfer (statt PowerShell) – siehe helper.rs
    #[cfg(windows)]
    {
        if args.iter().any(|a| a == "--slim-helper") {
            slimmanager_lib::helper::run_helper();
            return;
        }
        if let Some(i) = args.iter().position(|a| a == "--slim-svc") {
            let parent = args.get(i + 1).and_then(|s| s.parse().ok()).unwrap_or(0);
            let flag = args.get(i + 2).cloned().unwrap_or_default();
            if !flag.is_empty() {
                slimmanager_lib::helper::run_services(parent, &flag);
            }
            return;
        }
    }
    // Neustart mit Admin-Rechten: erst warten, bis die alte Instanz alles zurückgesetzt hat und beendet ist
    if let Some(i) = args.iter().position(|a| a == "--after") {
        if let Some(pid) = args.get(i + 1).and_then(|s| s.parse::<u32>().ok()) {
            slimmanager_lib::wait_for_exit(pid);
        }
    }
    slimmanager_lib::run()
}
