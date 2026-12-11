mod browser;

use browser::{
    browser_close_tab, browser_hide_all, browser_open_or_navigate, browser_sync_bounds,
    BrowserState,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(BrowserState::default())
        .invoke_handler(tauri::generate_handler![
            browser_open_or_navigate,
            browser_sync_bounds,
            browser_hide_all,
            browser_close_tab,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
