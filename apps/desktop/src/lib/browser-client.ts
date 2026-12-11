import { invoke } from "@tauri-apps/api/core";

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const nativeBrowserClient = {
  async openOrNavigate(
    tabId: string,
    url: string,
    bounds: BrowserBounds,
  ): Promise<string> {
    if (!isTauriRuntime()) {
      return url;
    }
    return invoke<string>("browser_open_or_navigate", {
      tabId,
      url,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    });
  },

  async syncBounds(
    tabId: string,
    bounds: BrowserBounds,
    visible: boolean,
  ): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("browser_sync_bounds", {
      tabId,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      visible,
    });
  },

  async hideAll(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("browser_hide_all");
  },

  async closeTab(tabId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("browser_close_tab", { tabId });
  },
};
