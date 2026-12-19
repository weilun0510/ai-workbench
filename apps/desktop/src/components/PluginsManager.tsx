import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginTransport } from "@workbench/contracts";
import { KeyRound, Plus, Puzzle, Trash2 } from "lucide-react";
import { useState } from "react";
import { workbenchApi } from "../api";

interface PluginsManagerProps {
  dark: boolean;
}

export function PluginsManager({ dark }: PluginsManagerProps) {
  const queryClient = useQueryClient();
  const [showInstallForm, setShowInstallForm] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [transport, setTransport] = useState<PluginTransport>("http");
  const [url, setUrl] = useState("");
  const [authHeaderName, setAuthHeaderName] = useState("Authorization");
  const [authHeaderPrefix, setAuthHeaderPrefix] = useState("Bearer ");
  const [command, setCommand] = useState("npx");
  const [argsText, setArgsText] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [editingSecretId, setEditingSecretId] = useState<string | null>(null);
  const [secretDraft, setSecretDraft] = useState("");

  const pluginsQuery = useQuery({
    queryKey: ["plugins"],
    queryFn: workbenchApi.getPlugins,
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      enabled?: boolean;
      secretValue?: string;
    }) =>
      workbenchApi.updatePlugin(payload.id, {
        enabled: payload.enabled,
        secretValue: payload.secretValue,
      }),
    onSuccess: () => {
      setEditingSecretId(null);
      setSecretDraft("");
      queryClient.invalidateQueries({ queryKey: ["plugins"] });
      queryClient.invalidateQueries({ queryKey: ["backup-status"] });
    },
  });

  const createMutation = useMutation({
    mutationFn: workbenchApi.createPlugin,
    onSuccess: () => {
      setShowInstallForm(false);
      setName("");
      setDescription("");
      setUrl("");
      setArgsText("");
      setSecretValue("");
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: ["plugins"] });
      queryClient.invalidateQueries({ queryKey: ["backup-status"] });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : String(err));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: workbenchApi.deletePlugin,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["plugins"] });
      queryClient.invalidateQueries({ queryKey: ["backup-status"] });
    },
  });

  const surface = dark
    ? "bg-white/[0.035] border-white/[0.075]"
    : "bg-[#f7f8fa] border-slate-900/[0.08]";
  const panel = dark
    ? "bg-[#141518] border-white/[0.075]"
    : "bg-white border-slate-900/[0.08]";
  const inputCls = dark
    ? "bg-[#1b1f26] border-white/[0.09] text-[#eef1f6]"
    : "bg-white border-slate-900/[0.12] text-[#111827]";
  const muted = dark ? "text-[#b2bac6]" : "text-[#4b5563]";

  const enabledCount =
    pluginsQuery.data?.filter((p) => p.enabled).length ?? 0;

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">
            扩展插件中心（Plugins · 跨 Agent 通用）
          </h2>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            已启用 {enabledCount}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setShowInstallForm((v) => !v);
          }}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${panel} hover:border-emerald-500/60`}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>安装自定义 MCP 插件</span>
        </button>
      </div>

      <p className={`text-xs leading-relaxed ${muted}`}>
        像 Antigravity / Cursor 一样按需启停外部 MCP 插件（如 Figma、Context7、Playwright）。开启后会自动注入所有
        ACP 会话；所有 Token 单独加密存储在本地 gitignore 文件中，不会随云备份泄漏。
      </p>

      {showInstallForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate({
              name,
              description,
              category: "custom",
              transport,
              url: transport === "http" ? url : undefined,
              authHeaderName:
                transport === "http" && secretValue.trim()
                  ? authHeaderName
                  : undefined,
              authHeaderPrefix:
                transport === "http" && secretValue.trim()
                  ? authHeaderPrefix
                  : undefined,
              command: transport === "stdio" ? command : undefined,
              args:
                transport === "stdio"
                  ? argsText
                      .trim()
                      .split(/\s+/)
                      .filter(Boolean)
                  : undefined,
              secretValue: secretValue.trim() || undefined,
              enabled: true,
            });
          }}
          className={`space-y-2.5 rounded-xl border p-3.5 text-xs ${surface}`}
        >
          <div className="grid grid-cols-2 gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="插件名称（如：GitHub / Supabase）"
              className={`rounded-lg border px-2.5 py-1.5 outline-none ${inputCls}`}
            />
            <select
              value={transport}
              onChange={(e) => setTransport(e.target.value as PluginTransport)}
              className={`rounded-lg border px-2.5 py-1.5 outline-none ${inputCls}`}
            >
              <option value="http">HTTP 远程 MCP (URL)</option>
              <option value="stdio">Stdio 本地命令 MCP (npx/node)</option>
            </select>
          </div>

          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="一句话描述用途（选填）"
            className={`w-full rounded-lg border px-2.5 py-1.5 outline-none ${inputCls}`}
          />

          {transport === "http" ? (
            <div className="space-y-2">
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="MCP URL（如 https://mcp.figma.com/mcp）"
                className={`w-full rounded-lg border px-2.5 py-1.5 font-mono outline-none ${inputCls}`}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={authHeaderName}
                  onChange={(e) => setAuthHeaderName(e.target.value)}
                  placeholder="鉴权 Header 名（如 Authorization）"
                  className={`rounded-lg border px-2.5 py-1.5 font-mono outline-none ${inputCls}`}
                />
                <input
                  value={authHeaderPrefix}
                  onChange={(e) => setAuthHeaderPrefix(e.target.value)}
                  placeholder="前缀（如 Bearer ）"
                  className={`rounded-lg border px-2.5 py-1.5 font-mono outline-none ${inputCls}`}
                />
              </div>
              <input
                type="password"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder="可选 Token（仅存本机，不入 Git）"
                className={`w-full rounded-lg border px-2.5 py-1.5 font-mono outline-none ${inputCls}`}
              />
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="命令（如 npx）"
                className={`rounded-lg border px-2.5 py-1.5 font-mono outline-none ${inputCls}`}
              />
              <input
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                placeholder="参数空格分隔（如 -y @upstash/context7-mcp）"
                className={`col-span-2 rounded-lg border px-2.5 py-1.5 font-mono outline-none ${inputCls}`}
              />
            </div>
          )}

          {formError && <p className="text-red-500">{formError}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowInstallForm(false)}
              className={`px-2 py-1 ${muted}`}
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!name.trim() || createMutation.isPending}
              className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              保存并安装
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-3">
        {pluginsQuery.data?.map((plugin) => (
          <div
            key={plugin.id}
            className={`rounded-xl border p-3.5 transition ${surface}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Puzzle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{plugin.name}</span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${panel} ${muted}`}
                    >
                      {plugin.transport}
                    </span>
                    {plugin.requiresSecret && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          plugin.hasSecret
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {plugin.hasSecret ? "密钥已配置" : "需配置 Token"}
                      </span>
                    )}
                  </div>
                  <p className={`mt-1 text-xs leading-relaxed ${muted}`}>
                    {plugin.description}
                  </p>
                  <div
                    className={`mt-1.5 font-mono text-[11px] opacity-75`}
                  >
                    {plugin.transport === "http"
                      ? plugin.url
                      : `${plugin.command} ${(plugin.args ?? []).join(" ")}`}
                  </div>
                  {plugin.docHint && (
                    <p className={`mt-1 text-[11px] ${muted}`}>
                      提示：{plugin.docHint}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {plugin.requiresSecret && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSecretId((prev) =>
                        prev === plugin.id ? null : plugin.id,
                      );
                      setSecretDraft("");
                    }}
                    className={`rounded-md border p-1.5 text-xs ${panel} hover:border-emerald-500/60`}
                    title="配置本机 Token"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                  </button>
                )}
                {!plugin.isPreset && (
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate(plugin.id)}
                    className={`rounded-md border p-1.5 text-zinc-400 hover:text-red-500 ${panel}`}
                    title="卸载插件"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={updateMutation.isPending}
                  onClick={() =>
                    updateMutation.mutate({
                      id: plugin.id,
                      enabled: !plugin.enabled,
                    })
                  }
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    plugin.enabled
                      ? "bg-emerald-600 text-white hover:bg-emerald-500"
                      : `border ${panel} ${muted} hover:border-emerald-500/60`
                  }`}
                >
                  {plugin.enabled ? "已开启" : "开启"}
                </button>
              </div>
            </div>

            {editingSecretId === plugin.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  updateMutation.mutate({
                    id: plugin.id,
                    secretValue: secretDraft,
                  });
                }}
                className="mt-3 flex items-center gap-2 border-t border-zinc-200/60 pt-3 dark:border-zinc-800"
              >
                <input
                  type="password"
                  value={secretDraft}
                  onChange={(e) => setSecretDraft(e.target.value)}
                  placeholder={plugin.secretHint ?? "输入新 Token（留空可清除）"}
                  className={`flex-1 rounded-lg border px-2.5 py-1 font-mono text-xs outline-none ${inputCls}`}
                />
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                >
                  保存密钥
                </button>
              </form>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
