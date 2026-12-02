// The shell does not open a console window on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    fermented_yogurt_shell_lib::run()
}
