#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod desktop;

fn main() {
    #[cfg(windows)]
    if let Err(error) = desktop::run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
