import { useCallback, useEffect, useState } from "react";
import { Bluetooth, Check, Play, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import { BridgeDeviceInfo, SkillInfo, SoulAuditEntry, SoulPlan, SoulPolicyConfig } from "../types";
import {
  cancelSoulRun,
  decideSoulApproval,
  executeSoulPlan,
  fetchBridgeDevices,
  fetchSoulPolicies,
  fetchSoulRuns,
  saveSoulPolicies,
  sendBridgeCommand,
} from "../lib/gateway";

interface SoulPlannerPanelProps {
  baseUrl: string;
  token: string;
  skills: SkillInfo[];
  onNotify: (msg: string) => void;
}

export function SoulPlannerPanel({ baseUrl, token, skills, onNotify }: SoulPlannerPanelProps) {
  const [goal, setGoal] = useState("");
  const [skillId, setSkillId] = useState("");
  const [runs, setRuns] = useState<SoulPlan[]>([]);
  const [audit, setAudit] = useState<SoulAuditEntry[]>([]);
  const [d1Bound, setD1Bound] = useState(false);
  const [policies, setPolicies] = useState<SoulPolicyConfig | null>(null);
  const [devices, setDevices] = useState<BridgeDeviceInfo[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    if (!token) return;
    fetchSoulRuns(baseUrl, token)
      .then((r) => {
        setRuns(r.runs || []);
        setAudit(r.audit || []);
        setD1Bound(Boolean(r.d1Bound));
      })
      .catch(() => {});
    fetchSoulPolicies(baseUrl, token).then(setPolicies).catch(() => {});
    fetchBridgeDevices(baseUrl, token).then(setDevices).catch(() => {});
  }, [baseUrl, token]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleRun() {
    if (!goal.trim() || !token) return;
    setBusy(true);
    try {
      const plan = await executeSoulPlan(baseUrl, token, {
        goal: goal.trim(),
        ...(skillId ? { skillId } : {}),
      });
      setGoal("");
      onNotify(
        plan.status === "awaiting_approval"
          ? "⚠ Plan paused for Level 3 human approval"
          : `✓ Plan ${plan.status}`,
      );
      refresh();
    } catch (e) {
      onNotify(`✗ ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div
        className="p-3.5 rounded-xl border space-y-2.5"
        style={{ background: "var(--surface)", borderColor: "var(--border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold">SOUL Agentic DAG Planner &amp; Permission Gate</div>
            <div className="text-[11px]" style={{ color: "var(--muted)" }}>
              Multi-step sequential/parallel workflows with Level 1/2/3 risk gates &amp; verification. Storage:{" "}
              {d1Bound ? "Cloudflare D1 + KV" : "Cloudflare KV"}
            </div>
          </div>
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px]"
            style={{ borderColor: "var(--border)" }}
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>

        <textarea
          rows={2}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Command SOUL (e.g. Inspect active providers, research latest arXiv agent papers, and draft a summary)..."
          className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
          style={{ background: "var(--bg)", borderColor: "var(--border)" }}
        />

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={skillId}
            onChange={(e) => setSkillId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border text-xs outline-none"
            style={{ background: "var(--bg)", borderColor: "var(--border)" }}
          >
            <option value="">Auto-match Skill &amp; Tools</option>
            {skills.map((s) => (
              <option key={s.id} value={s.id}>
                Skill: {s.name || s.id}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={busy || !goal.trim() || !token}
            onClick={handleRun}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium disabled:opacity-50"
            style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
          >
            <Play className="w-3.5 h-3.5" /> {busy ? "Planning..." : "Plan & Execute"}
          </button>
        </div>
      </div>

      {/* Granular Permission Policies */}
      {policies && (
        <div
          className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ background: "var(--surface)", borderColor: "var(--border)" }}
        >
          <span className="font-semibold">Permission Policy:</span>
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={policies.autoApproveLevel1}
                onChange={async (e) => {
                  const p = await saveSoulPolicies(baseUrl, token, { autoApproveLevel1: e.target.checked });
                  setPolicies(p);
                }}
              />
              L1 Read Auto
            </label>
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={policies.autoApproveLevel2}
                onChange={async (e) => {
                  const p = await saveSoulPolicies(baseUrl, token, { autoApproveLevel2: e.target.checked });
                  setPolicies(p);
                }}
              />
              L2 Reversible Auto
            </label>
            <label className="inline-flex items-center gap-1 text-[var(--warn)]">
              <input
                type="checkbox"
                checked={policies.autoApproveLevel3}
                onChange={async (e) => {
                  const p = await saveSoulPolicies(baseUrl, token, { autoApproveLevel3: e.target.checked });
                  setPolicies(p);
                }}
              />
              L3 Consequential Auto (off recommended)
            </label>
          </div>
        </div>
      )}

      {/* Plans & Level 3 Approval Checkpoints */}
      <div className="space-y-2.5">
        {runs.length === 0 && (
          <div className="text-xs px-1" style={{ color: "var(--muted)" }}>
            No workflow runs yet. Issue an objective above to construct a verified DAG execution plan.
          </div>
        )}
        {runs.map((plan) => (
          <div
            key={plan.id}
            className="p-3 rounded-xl border space-y-2 text-xs"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-semibold truncate">{plan.title}</div>
                <div className="text-[11px] opacity-65 font-mono">{plan.id}</div>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] uppercase font-bold"
                  style={{
                    background:
                      plan.status === "completed"
                        ? "rgba(34,197,94,.16)"
                        : plan.status === "awaiting_approval"
                          ? "rgba(245,158,11,.2)"
                          : "var(--bg)",
                    color:
                      plan.status === "completed"
                        ? "var(--ok)"
                        : plan.status === "awaiting_approval"
                          ? "var(--warn)"
                          : "var(--text-soft)",
                  }}
                >
                  {plan.status}
                </span>
                {(plan.status === "running" || plan.status === "awaiting_approval") && (
                  <button
                    type="button"
                    onClick={async () => {
                      await cancelSoulRun(baseUrl, token, plan.id);
                      refresh();
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px]"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <XCircle className="w-3 h-3" /> Cancel
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              {plan.steps.map((st) => (
                <div
                  key={st.id}
                  className="p-2 rounded-lg border space-y-1 text-[11px]"
                  style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-medium">
                      [{st.id}] {st.title}{" "}
                      <span className="font-mono opacity-60">({st.toolName})</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px]"
                        style={{
                          background:
                            st.riskLevel >= 3
                              ? "rgba(239,68,68,.16)"
                              : st.riskLevel === 2
                                ? "rgba(245,158,11,.16)"
                                : "rgba(34,197,94,.16)",
                          color:
                            st.riskLevel >= 3
                              ? "var(--bad)"
                              : st.riskLevel === 2
                                ? "var(--warn)"
                                : "var(--ok)",
                        }}
                      >
                        L{st.riskLevel}
                      </span>
                      <span className="font-mono text-[10px] opacity-80">{st.status}</span>
                    </div>
                  </div>
                  {st.status === "awaiting_approval" && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="inline-flex items-center gap-1 text-[var(--warn)]">
                        <ShieldAlert className="w-3.5 h-3.5" /> Consequential step requires owner approval:
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await decideSoulApproval(baseUrl, token, plan.id, "approve", st.id);
                            refresh();
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium"
                        style={{ background: "#16a34a", color: "#fff" }}
                      >
                        <Check className="w-3 h-3" /> Approve &amp; Resume
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await decideSoulApproval(baseUrl, token, plan.id, "deny", st.id);
                            refresh();
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg border text-[11px] text-[var(--bad)]"
                        style={{ borderColor: "var(--border)" }}
                      >
                        Deny
                      </button>
                    </div>
                  )}
                  {st.evidence && (
                    <div className="opacity-70 font-mono truncate" title={st.evidence}>
                      ✓ Evidence: {st.evidence}
                    </div>
                  )}
                  {st.error && <div className="text-[var(--bad)]">✗ {st.error}</div>}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Paired Bridges & Bluetooth Capability Registry */}
      <div
        className="p-3 rounded-xl border space-y-2 text-xs"
        style={{ background: "var(--surface)", borderColor: "var(--border)" }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-semibold">
            <Bluetooth className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            <span>Local Bridges &amp; Device Capability Registry ({devices.length})</span>
          </div>
        </div>
        {devices.length === 0 ? (
          <div className="text-[11px]" style={{ color: "var(--muted)" }}>
            No Android/Desktop bridges connected yet. Install &amp; start SOUL Bridge on Android/Desktop to sync BLE, Classic Bluetooth &amp; local tools.
          </div>
        ) : (
          <div className="space-y-1.5">
            {devices.map((d) => (
              <div
                key={d.id}
                className="p-2 rounded-lg border space-y-1 text-[11px]"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium truncate">
                    {d.alias}{" "}
                    <span className="font-mono opacity-65">
                      ({d.platform}/{d.transport})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {d.batteryPct != null && (
                      <span className="px-1.5 py-0.5 rounded bg-white/5">{d.batteryPct}%</span>
                    )}
                    <span
                      className="px-1.5 py-0.5 rounded uppercase font-semibold text-[10px]"
                      style={{
                        background: d.connected ? "rgba(34,197,94,.16)" : "var(--surface)",
                        color: d.connected ? "var(--ok)" : "var(--muted)",
                      }}
                    >
                      {d.connected ? "connected" : d.status}
                    </span>
                    {d.supportedCommands?.includes("status") && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const c = await sendBridgeCommand(baseUrl, token, { deviceId: d.id, command: "status" });
                            onNotify(`Queued status check (${c.id})`);
                          } catch (e) {
                            onNotify(`✗ ${(e as Error).message}`);
                          }
                        }}
                        className="px-2 py-0.5 rounded border text-[10px]"
                        style={{ borderColor: "var(--border)" }}
                      >
                        Ping
                      </button>
                    )}
                  </div>
                </div>
                <div className="opacity-70 truncate">
                  Commands: {(d.supportedCommands || []).join(", ") || "none"}
                </div>
                {d.limitations && d.limitations.length > 0 && (
                  <div className="text-[var(--warn)] truncate" title={d.limitations.join("; ")}>
                    Limit: {d.limitations.join("; ")}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Audit Trail */}
      {audit.length > 0 && (
        <div
          className="p-3 rounded-xl border space-y-1.5"
          style={{ background: "var(--code-bg)", borderColor: "var(--border)", color: "#e6edf3" }}
        >
          <div className="text-[11px] font-semibold opacity-80">SOUL Execution Audit Log</div>
          <div className="max-h-36 overflow-y-auto space-y-1 font-mono text-[11px]">
            {audit.slice(0, 15).map((a) => (
              <div key={a.id} className="truncate opacity-85">
                {a.createdAt.slice(11, 19)} [L{a.riskLevel}][{a.actor}] {a.action} — {a.evidence}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
