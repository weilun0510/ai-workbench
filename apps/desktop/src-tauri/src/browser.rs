use std::collections::HashSet;
use std::sync::Mutex;
use tauri::{
    webview::WebviewBuilder, AppHandle, LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl,
};
use url::Url;

/// 遵循波波《AI 编程实践》第 94 篇 workbench-22-browser-workspace：
/// 仅允许主窗口 WebView 操控内置子 WebView，严禁子网页跨权限调用宿主命令。
pub struct BrowserState {
    pub managed_tabs: Mutex<HashSet<String>>,
}

impl Default for BrowserState {
    fn default() -> Self {
        Self {
            managed_tabs: Mutex::new(HashSet::new()),
        }
    }
}

fn ensure_main_caller(webview: &Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("仅允许主工作台窗口调用内置浏览器控制命令".to_string());
    }
    Ok(())
}

fn parse_safe_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL 不能为空".to_string());
    }
    let normalized = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.starts_with("localhost") || trimmed.starts_with("127.0.0.1") {
        format!("http://{trimmed}")
    } else if trimmed.contains('.') && !trimmed.contains(' ') {
        format!("https://{trimmed}")
    } else {
        format!("https://www.google.com/search?q={trimmed}")
    };

    let parsed = Url::parse(&normalized).map_err(|e| format!("无效 URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("仅允许 http/https 协议".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("禁止在内置浏览器 URL 中携带内嵌认证凭证".to_string());
    }
    // 防止在内置浏览器内递归加载工作台自身前端端口
    if let (Some(host), Some(port)) = (parsed.host_str(), parsed.port()) {
        if (host == "localhost" || host == "127.0.0.1") && (port == 5173 || port == 4310) {
            return Err("禁止递归加载工作台自身端口".to_string());
        }
    }
    Ok(parsed)
}

fn tab_label(tab_id: &str) -> String {
    format!("browser-tab-{tab_id}")
}

#[tauri::command]
pub async fn browser_open_or_navigate(
    app: AppHandle,
    caller: Webview,
    tab_id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<String, String> {
    ensure_main_caller(&caller)?;
    let parsed = parse_safe_url(&url)?;
    let label = tab_label(&tab_id);

    // 切换或打开当前标签前先隐藏其余受管子 WebView，避免多层重叠
    let other_labels: Vec<String> = app
        .state::<BrowserState>()
        .managed_tabs
        .lock()
        .map(|s| s.iter().filter(|l| *l != &label).cloned().collect())
        .unwrap_or_default();
    for other in other_labels {
        if let Some(wv) = app.get_webview(&other) {
            let _ = wv.hide();
        }
    }

    if let Some(existing) = app.get_webview(&label) {
        existing
            .navigate(parsed.clone())
            .map_err(|e| format!("导航失败: {e}"))?;
        let _ = existing.set_position(LogicalPosition::new(x, y));
        let _ = existing.set_size(LogicalSize::new(width.max(100.0), height.max(100.0)));
        let _ = existing.show();
        return Ok(parsed.to_string());
    }

    let main_window = app
        .get_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed.clone()));
    main_window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width.max(100.0), height.max(100.0)),
        )
        .map_err(|e| format!("创建内置浏览器子 WebView 失败: {e}"))?;

    if let Ok(mut tabs) = app.state::<BrowserState>().managed_tabs.lock() {
        tabs.insert(label);
    }

    Ok(parsed.to_string())
}

#[tauri::command]
pub async fn browser_sync_bounds(
    app: AppHandle,
    caller: Webview,
    tab_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    ensure_main_caller(&caller)?;
    let label = tab_label(&tab_id);
    if let Some(wv) = app.get_webview(&label) {
        if visible && width >= 40.0 && height >= 40.0 {
            let _ = wv.set_position(LogicalPosition::new(x, y));
            let _ = wv.set_size(LogicalSize::new(width, height));
            let _ = wv.show();
        } else {
            let _ = wv.hide();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_hide_all(app: AppHandle, caller: Webview) -> Result<(), String> {
    ensure_main_caller(&caller)?;
    let labels: Vec<String> = app
        .state::<BrowserState>()
        .managed_tabs
        .lock()
        .map(|s| s.iter().cloned().collect())
        .unwrap_or_default();

    for label in labels {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.hide();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_close_tab(
    app: AppHandle,
    caller: Webview,
    tab_id: String,
) -> Result<(), String> {
    ensure_main_caller(&caller)?;
    let label = tab_label(&tab_id);
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.close();
    }
    if let Ok(mut tabs) = app.state::<BrowserState>().managed_tabs.lock() {
        tabs.remove(&label);
    }
    Ok(())
}
