// agy — one-shot prompts to the Google Gemini CLI, exposed as OpenCode V2 tools.
//
// Model inventory is derived at load time from `agy models` so the tool
// description and the `agy_models` passthrough stay current without edits.
// Timeouts are resolved from the TIMEOUT_FAMILIES table below; pass an
// explicit `timeout` for exceptions.
//
// Quota gate: `agy --print /usage` reports the account's remaining quota per
// billing pool (a weekly and a five-hour row per pool), and the pool a model
// draws from is not derivable from the id, so it is a table (POOL_RULES plus
// the `usagePools` overrides in agy.jsonc or plugin `options`). A call whose
// pool is below the configured minimum is refused with the reset time and the
// models that are still serveable, because agy's own failure for an exhausted
// pool is opaque. The gate is advisory everywhere else: an unknown pool or an
// unreadable table proceeds and is reported, never blocked.
//
// Env: AGY_DISABLE=1 disables the tools for the session. It returns before the
// model inventory is read, so a gated load spawns no `agy models` child: no
// inventory, no timeout table, and no tools.

const FALLBACK_MODELS: [string, string][] = [
  ["gemini-4-neon-high", "Gemini Neon (High)"],
  ["gemini-4-neon-xhigh", "Gemini Neon (XHigh)"],
  ["gemini-4-neon-medium", "Gemini Neon (Medium)"],
  ["gemini-4-neon-low", "Gemini Neon (Low)"],
  ["gemini-4-carbon-medium", "Gemini Carbon (Medium)"],
  ["gemini-4-carbon-high", "Gemini Carbon (High)"],
  ["gemini-4-carbon-low", "Gemini Carbon (Low)"],
  ["gemini-helium-high", "Gemini Helium (High)"],
  ["gemini-helium-xhigh", "Gemini Helium (XHigh)"],
  ["gemini-helium-medium", "Gemini Helium (Medium)"],
  ["gemini-helium-low", "Gemini Helium (Low)"],
  ["gemini-4-hydrogen-high", "Gemini Hydrogen (High)"],
  ["gemini-4-hydrogen-xhigh", "Gemini Hydrogen (XHigh)"],
  ["gemini-4-hydrogen-medium", "Gemini Hydrogen (Medium)"],
  ["gemini-4-hydrogen-low", "Gemini Hydrogen (Low)"],
  ["gemini-pro-orchestrator-neon", "Orchestrator (Neon)"],
  ["gemini-pro-orchestrator", "Orchestrator (Carbon)"],
  ["claude-opus-5-5-low", "Claude Opus 5.5 (Low)"],
  ["claude-opus-5-5-medium", "Claude Opus 5.5 (Medium)"],
  ["claude-opus-5-5-high", "Claude Opus 5.5 (High)"],
  ["claude-sonnet-5-5-low", "Claude Sonnet 5.5 (Low)"],
  ["claude-sonnet-5-5-medium", "Claude Sonnet 5.5 (Medium)"],
  ["claude-sonnet-5-5-high", "Claude Sonnet 5.5 (High)"],
];

type ModelEntry = { id: string; label: string };

export function defaultConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base = xdg ? xdg : `${process.env.HOME ?? ""}/.config`;
  return `${base}/opencode/agy.jsonc`;
}

export type Config = {
  defaultModel: string;
  usagePools: Record<string, string>;
  minRemaining: number;
  warnAt: number;
};

type UsageRow = { pool: string; limit: string; remaining: number; resets: string };

// Explicit per-model overrides of the `usagePools` substring map below.
const POOL_RULES: [string, string][] = [
  ["gpt-oss", "Claude and GPT models"],
  ["claude", "Claude and GPT models"],
  ["gemini", "Gemini Models"],
];

// Remaining quota below which a call is refused, unless `skip_quota_gate` says
// otherwise. A zero-percent pool is agy's own limit; the margin exists so the
// agent learns it is near empty before spending the last of a window.
const DEFAULT_MIN_REMAINING = 0;

// Remaining quota below which a call still proceeds but says so. Zero means
// never warn, because a pool at 0% is refused by `minRemaining` instead.
const DEFAULT_WARN_AT = 0;

// One percentage setting, 0..100. Anything else in the file falls back rather
// than being guessed at: a typo must not silently widen or narrow the gate.
function percentage(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : fallback;
}

export function stripComments(text: string): string {
  return text
    .replace(/"(?:\\.|[^"\\])*"|\/\/.*$/gm, (match) => (match.startsWith('"') ? match : ""))
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/,(\s*[}\]])/g, "$1");
}

export function normalizeConfigObject(parsed: Record<string, unknown>, fallback?: Config): Config {
  const base: Config = fallback ?? {
    defaultModel: "",
    usagePools: {},
    minRemaining: DEFAULT_MIN_REMAINING,
    warnAt: DEFAULT_WARN_AT,
  };
  const model =
    typeof parsed.defaultModel === "string" ? parsed.defaultModel.trim() : base.defaultModel;
  const usagePools: Record<string, string> = { ...base.usagePools };
  const raw = parsed.usagePools;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const needle = key.trim();
      const pool = typeof value === "string" ? value.trim() : "";
      if (needle && pool) usagePools[needle] = pool;
    }
  }
  const minRemaining = percentage(parsed.minRemaining, base.minRemaining);
  const warnAt = percentage(parsed.warnAt, base.warnAt);
  return { defaultModel: model, usagePools, minRemaining, warnAt };
}

// Pure: raw config bytes in, resolved config out. Malformed input and a
// non-string `defaultModel` both coerce to the empty-string fallback, which the
// caller reads as "unset". A `usagePools` entry is honoured only when it maps a
// model-id substring to a non-empty pool name; anything else falls to the rule
// table, which the caller reads as "no override".
export function parseConfig(text: string): Config {
  try {
    const parsed = JSON.parse(stripComments(text)) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return normalizeConfigObject({});
    }
    return normalizeConfigObject(parsed);
  } catch {
    return normalizeConfigObject({});
  }
}

async function loadConfig(pluginOptions?: unknown): Promise<Config> {
  let fileConfig = parseConfig("");
  try {
    const configPath =
      pluginOptions &&
      typeof pluginOptions === "object" &&
      typeof (pluginOptions as Record<string, unknown>).configPath === "string"
        ? ((pluginOptions as Record<string, unknown>).configPath as string)
        : defaultConfigPath();
    const file = Bun.file(configPath);
    if (await file.exists()) {
      fileConfig = parseConfig(await file.text());
    }
  } catch {
    // Fallback to empty config if file cannot be read
  }
  if (pluginOptions && typeof pluginOptions === "object" && !Array.isArray(pluginOptions)) {
    return normalizeConfigObject(pluginOptions as Record<string, unknown>, fileConfig);
  }
  return fileConfig;
}

// Pure: `agy models` stdout in, inventory out. A row is a tab-separated
// `id\tlabel`; blank lines are skipped, an id carrying a space is rejected
// (ids are space-free by contract), everything after the first tab is the label.
export function parseModels(text: string): ModelEntry[] {
  const models: ModelEntry[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [id, ...rest] = trimmed.split("\t");
    if (!id || id.includes(" ")) continue;
    const label = rest.join("\t").trim();
    if (!label) continue;
    models.push({ id, label });
  }
  return models;
}

async function fetchModels(): Promise<ModelEntry[]> {
  try {
    const proc = Bun.spawn(["agy", "models"], {
      stdout: "pipe",
      stderr: "pipe",
      signal: AbortSignal.timeout(15_000),
    });
    const [text, , exit] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exit !== 0) return [];
    return parseModels(text);
  } catch {
    return [];
  }
}

// Pure: `agy --print /usage` stdout in, quota rows out. A row is
// `pool\tlimit name\tNN%\tRESET`, with each field padded by spaces; lines that
// do not parse are skipped rather than aborting the table. A percentage outside
// 0..100 is treated as unparseable: neither a quota verdict nor a budget
// comparison can use it.
export function parseUsage(text: string): UsageRow[] {
  const rows: UsageRow[] = [];
  for (const line of text.split("\n")) {
    const fields = line.split("\t").map((f) => f.trim());
    if (fields.length < 4) continue;
    const [pool, limit, pct, ...rest] = fields;
    if (!pool || !limit || !pct.endsWith("%")) continue;
    const remaining = Number(pct.slice(0, -1));
    if (!Number.isInteger(remaining) || remaining < 0 || remaining > 100) continue;
    const resets = rest.join("\t").trim();
    rows.push({ pool, limit, remaining, resets });
  }
  return rows;
}

// Pure: model id + config overrides in, the usage pool its quota is drawn from,
// or null when the id names no known family. Config overrides win, then the
// rule table; a family with no quota row is served from its provider's pool.
export function usagePoolFor(
  model: string | undefined,
  pools: Record<string, string>,
): string | null {
  if (!model) return null;
  for (const [needle, pool] of Object.entries(pools)) {
    if (model.includes(needle)) return pool;
  }
  for (const [needle, pool] of POOL_RULES) {
    if (model.includes(needle)) return pool;
  }
  return null;
}

// Pure: quota rows in, the pools agy could not report on. A table that lost the
// account-wide pool cannot gate anything that falls back to it.
export function missingPools(rows: UsageRow[], expected: string[]): string[] {
  return expected.filter((pool) => !rows.some((row) => row.pool === pool));
}

const ACCOUNT_POOL = "Gemini Models";

// Pure: whether a row's percentage leaves room for a call. The minimum is a
// floor the caller may raise, but 0% is spent regardless — a pool at zero has
// nothing to give and must report as blocked even with the floor at zero.
function openRemaining(remaining: number, minRemaining: number): boolean {
  return remaining > minRemaining || (remaining > 0 && remaining === minRemaining);
}

// Pure: what remains callable, so a refusal is actionable rather than a wall.
// `fallbacks` names the other pools and what is left in each, and `catalogue`
// splits the models by whether their own pool is under the minimum. Returns
// those choices, with the offending models and their pools.
export function options(
  candidates: ModelEntry[],
  rows: UsageRow[],
  pools: Record<string, string>,
  minRemaining: number,
): string {
  // A pool's five-hour row can be at 0% while its weekly row still has room;
  // the tighter row is what a call would run into, so the pool is open only if
  // every row is above the minimum. A 0% row is spent whatever the minimum is.
  const poolOpen = (pool: string) =>
    rows
      .filter((row) => row.pool === pool)
      .every((row) => openRemaining(row.remaining, minRemaining));
  const usable = [...new Set(rows.map((row) => row.pool))]
    .filter(poolOpen)
    .map(
      (pool) =>
        `${pool} (${Math.min(...rows.filter((r) => r.pool === pool).map((r) => r.remaining))}%)`,
    );
  const statusOf = (id: string) => assessQuota(id, rows, pools, minRemaining).status;
  const blocked = candidates.filter((m) => statusOf(m.id) === "blocked").map((m) => m.id);
  const open = candidates.filter((m) => statusOf(m.id) === "ready").map((m) => m.id);
  const lines = [
    usable.length > 0 ? `Pools with room: ${usable.join(", ") || "none"}.` : "No pool has room.",
    open.length > 0
      ? `Models callable now: ${open.join(", ")}.`
      : "No catalogue model is callable now.",
  ];
  if (blocked.length > 0)
    lines.push(`Refused (own pool under the minimum): ${blocked.join(", ")}.`);
  return lines.join("\n");
}

async function fetchUsage(): Promise<UsageRow[]> {
  try {
    const proc = Bun.spawn(["agy", "--print", "/usage"], {
      stdout: "pipe",
      stderr: "pipe",
      cwd: "/tmp",
      signal: AbortSignal.timeout(15_000),
    });
    const [text, , exit] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exit !== 0) return [];
    return parseUsage(text);
  } catch {
    return [];
  }
}

// Timeout rules, resolved by matching the model id against each family's
// `match` substrings in order; the first match wins. `tiers` maps an optional
// effort suffix to seconds, `base` covers ids with no tier. Ids matching no
// family fall back to DEFAULT_TIMEOUT, so a newly released model is served
// conservatively rather than failing.
const DEFAULT_TIMEOUT = 120;

type TimeoutFamily = { match: string[]; tiers?: Record<string, number>; base?: number };

const TIMEOUT_FAMILIES: TimeoutFamily[] = [
  { match: ["orchestrator"], base: 150 },
  { match: ["neon"], tiers: { xhigh: 180, high: 120, medium: 90, low: 60 }, base: 120 },
  { match: ["carbon"], tiers: { high: 120, medium: 90, low: 60 }, base: 90 },
  { match: ["helium"], tiers: { xhigh: 90, high: 60, medium: 45, low: 30 }, base: 60 },
  { match: ["hydrogen"], tiers: { xhigh: 120, high: 90, medium: 60, low: 45 }, base: 90 },
  { match: ["flash"], tiers: { low: 30, medium: 45, high: 60 }, base: 60 },
  { match: ["pro"], tiers: { low: 75, high: 90 }, base: 90 },
  { match: ["opus"], base: 150 },
  { match: ["sonnet"], base: 120 },
  { match: ["gpt-oss"], base: 90 },
];

export function getTimeout(model?: string, explicit?: number): number {
  if (explicit) return explicit;
  if (!model) return DEFAULT_TIMEOUT;
  for (const family of TIMEOUT_FAMILIES) {
    if (!family.match.some((needle) => model.includes(needle))) continue;
    const tiers = Object.entries(family.tiers ?? {}).sort(([a], [b]) => b.length - a.length);
    for (const [tier, seconds] of tiers) {
      if (model.includes(tier)) return seconds;
    }
    return family.base ?? DEFAULT_TIMEOUT;
  }
  return DEFAULT_TIMEOUT;
}

// Pure: the full argv for one `agy --print` run, as a function of the request,
// the resolved default, and the session directory. An explicit `model` always
// wins; otherwise the configured default; otherwise no `--model` at all, letting
// agy pick. `--add-dir` is emitted only when a directory is known.
export function buildArgs(
  input: { prompt: string; model?: string; timeout?: number },
  defaultModel: string,
  directory?: string | null,
): string[] {
  const chosen = input.model || defaultModel || undefined;
  const modelArg = chosen ? ["--model", chosen] : [];
  const addDir = directory ? ["--add-dir", directory] : [];
  const timeout = getTimeout(chosen, input.timeout);
  return [
    "agy",
    "--print",
    input.prompt,
    "--print-timeout",
    `${timeout}s`,
    "--dangerously-skip-permissions",
    ...addDir,
    ...modelArg,
  ];
}

// Pure: the request's resolved quota state.
export type Quota =
  | { status: "ready"; pool: string; limit: string; remaining: number; resets: string }
  | { status: "warn"; pool: string; limit: string; remaining: number; resets: string }
  | { status: "blocked"; pool: string; limit: string; remaining: number; resets: string }
  | { status: "unknown"; reason: string };

function bindingRow(rows: UsageRow[]): UsageRow {
  return rows.reduce((a, b) =>
    b.remaining < a.remaining || (b.remaining === a.remaining && b.resets > a.resets) ? b : a,
  );
}

function severity(
  rows: UsageRow[],
  minRemaining: number,
  warnAt: number,
): "blocked" | "warn" | "ready" {
  if (!rows.every((row) => openRemaining(row.remaining, minRemaining))) return "blocked";
  if (!rows.every((row) => openRemaining(row.remaining, warnAt))) return "warn";
  return "ready";
}

export function assessQuota(
  model: string | undefined,
  rows: UsageRow[],
  pools: Record<string, string>,
  minRemaining: number,
  warnAt = DEFAULT_WARN_AT,
): Quota {
  if (rows.length === 0) {
    return { status: "unknown", reason: "agy reported no quota table (`agy --print /usage`)" };
  }
  const pool = usagePoolFor(model, pools);
  if (pool === null) {
    if (!model) {
      return {
        status: "unknown",
        reason:
          "no model resolved, so the quota pool is undetermined; pass `model` to gate the call",
      };
    }
    return {
      status: "unknown",
      reason: `model \`${model}\` matches no quota pool; add it to \`usagePools\` in agy.jsonc`,
    };
  }
  const own = rows.filter((row) => row.pool === pool);
  if (own.length === 0 && pool !== ACCOUNT_POOL) {
    return { status: "unknown", reason: `no quota row for pool \`${pool}\`` };
  }
  const account =
    pool !== ACCOUNT_POOL && pool.startsWith("Gemini ")
      ? rows.filter((row) => row.pool === ACCOUNT_POOL)
      : [];
  const scoped = own.length > 0 ? own : account;
  if (scoped.length === 0) {
    return { status: "unknown", reason: `no quota row for pool \`${pool}\`` };
  }
  const binding = bindingRow(scoped);
  const verdict = {
    pool: binding.pool,
    limit: binding.limit,
    remaining: binding.remaining,
    resets: binding.resets,
  };
  if (account.length > 0) {
    if (severity(account, minRemaining, minRemaining) === "blocked") {
      const accountBinding = bindingRow(account);
      return {
        status: "blocked",
        pool: accountBinding.pool,
        limit: accountBinding.limit,
        remaining: accountBinding.remaining,
        resets: accountBinding.resets,
      };
    }
    const ownSeverity = severity(own, minRemaining, warnAt);
    if (ownSeverity === "blocked") return { status: "blocked", ...verdict };
    return { status: ownSeverity, ...verdict };
  }
  const status = severity(own, minRemaining, warnAt);
  return { status, ...verdict };
}

function formatReset(resets: string): string {
  return resets ? `, resets ${resets}` : "";
}

export function gateMessage(
  requested: string | undefined,
  chosen: string | undefined,
  quota: Extract<Quota, { status: "blocked" }>,
  candidates: ModelEntry[],
  rows: UsageRow[],
  pools: Record<string, string>,
  minRemaining: number,
): string {
  return [
    `agy refused: ${quota.pool} has ${quota.remaining}% of the ${quota.limit} left ` +
      `(minimum ${minRemaining}%)${formatReset(quota.resets)}.`,
    requested
      ? `Requested model: ${requested}.`
      : `No model was named; the configured default \`${chosen}\` was resolved.`,
    options(candidates, rows, pools, minRemaining),
    "To proceed: choose a model listed as callable now, wait for the reset above, or pass " +
      "`skip_quota_gate: true` to let agy attempt the call and report its own limit error.",
  ].join("\n");
}

export function warnMessage(quota: Extract<Quota, { status: "warn" }>): string {
  return (
    `agy warning: ${quota.pool} has ${quota.remaining}% of the ${quota.limit} left ` +
    `(warn line)${formatReset(quota.resets)}; the account still has room, so the call proceeded.`
  );
}

function usageNote(quota: Quota): string {
  if (quota.status === "unknown") return `Quota unresolved: ${quota.reason}.`;
  if (quota.status === "blocked") return `Quota blocked: ${quota.pool} has ${quota.remaining}%.`;
  return `${quota.pool} quota: ${quota.remaining}% of the ${quota.limit} left${formatReset(quota.resets)}.`;
}

function buildDescription(
  models: ModelEntry[],
  defaultModel: string,
  pools: Record<string, string>,
): string {
  const parts = models.map((m) => `${m.id} (${m.label}): ${getTimeout(m.id)}s`);
  const inventory = parts.length > 0 ? parts.join(", ") : "inventory unavailable";
  const defaultNote = defaultModel
    ? ` When \`model\` is omitted the configured default \`${defaultModel}\` is used.`
    : " When `model` is omitted, agy chooses its own default.";
  return (
    "Send a one-shot prompt to agy (Google Gemini CLI) and return the response. " +
    "Model-aware timeouts: " +
    inventory +
    "." +
    defaultNote +
    " Pass `model` with an ID from the `agy_models` tool, and `timeout` (seconds) to override. " +
    "Unknown model IDs fail explicitly rather than silently. " +
    "The call is gated on account quota: `agy_usage` reports the remaining percentage " +
    "and reset time for each pool (" +
    Object.keys(pools).length +
    " configured model overrides), a call the account pool cannot fund fails as an error " +
    "naming the pool and its reset, and a call whose own pool is running low proceeds " +
    "with a warning. " +
    "Quota pools are independent billing tiers, not models: Gemini models share `Gemini Models` " +
    "and Claude/GPT models share `Claude and GPT models`, so a model in one pool can be used " +
    "without spending the other pool's quota — check `agy_usage` before choosing a heavy model " +
    "for a long task."
  );
}

export default {
  id: "agy",
  setup: async (ctx: any) => {
    if (process.env.AGY_DISABLE === "1" || ctx?.options?.disabled === true) return;

    const models = await fetchModels();
    const inventory: ModelEntry[] =
      models.length > 0 ? models : FALLBACK_MODELS.map(([id, label]) => ({ id, label }));
    const config = await loadConfig(ctx?.options);
    const minRemaining = config.minRemaining;
    const warnAt = config.warnAt;

    ctx.tool.transform((editor: any) => {
      editor.add({
        name: "agy",
        description: buildDescription(inventory, config.defaultModel, config.usagePools),
        input: {
          type: "object",
          properties: {
            prompt: { type: "string", description: "The prompt to send to agy" },
            model: {
              type: "string",
              description:
                "Model ID from the `agy_models` tool (e.g. 'gemini-4-neon-high' or 'claude-sonnet-5-5-high'). " +
                "Omit to use the configured default, or agy's own default if none is set.",
            },
            timeout: {
              type: "integer",
              minimum: 10,
              maximum: 300,
              description:
                "Timeout in seconds. Overrides the model-aware default. Use for long-running analysis.",
            },
            skip_quota_gate: {
              type: "boolean",
              description:
                "Proceed even when the model's quota pool is exhausted. The run then fails at agy " +
                "instead of here; use it only to confirm that the pool is the cause.",
            },
          },
          required: ["prompt"],
          additionalProperties: false,
        },
        execute: async (
          input: { prompt: string; model?: string; timeout?: number; skip_quota_gate?: boolean },
          context: any,
        ) => {
          const chosen = input.model || config.defaultModel || undefined;
          const rows = await fetchUsage();
          const quota = input.skip_quota_gate
            ? ({ status: "unknown", reason: "the quota gate was skipped" } as const)
            : assessQuota(chosen, rows, config.usagePools, minRemaining, warnAt);
          if (quota.status === "blocked") {
            throw new Error(
              gateMessage(
                input.model,
                chosen,
                quota,
                inventory,
                rows,
                config.usagePools,
                minRemaining,
              ),
            );
          }
          const proc = Bun.spawn(buildArgs(input, config.defaultModel, ctx.location?.directory), {
            stdout: "pipe",
            stderr: "pipe",
          });
          const abort = () => proc.kill();
          context?.signal?.addEventListener("abort", abort, { once: true });
          try {
            const [text, err, exit] = await Promise.all([
              new Response(proc.stdout).text(),
              new Response(proc.stderr).text(),
              proc.exited,
            ]);
            if (exit !== 0) {
              return {
                content:
                  `agy failed (exit ${exit}): ${err || text}` +
                  (quota.status === "unknown"
                    ? `\nQuota was unresolved before the call: ${quota.reason}.`
                    : ""),
              };
            }
            const warning = quota.status === "warn" ? `${warnMessage(quota)}\n\n` : "";
            return { content: warning + text };
          } finally {
            context?.signal?.removeEventListener("abort", abort);
          }
        },
      });

      editor.add({
        name: "agy_usage",
        description:
          "Report the account's agy quota: one tab-separated `pool\tlimit\tremaining%\tresets` " +
          "row per pool, plus the pool each catalogue model draws from and the timeouts. Call it " +
          "before choosing a heavy model, and to decide which model to fall back to when a pool " +
          "is exhausted. Pools are billing tiers, not models.",
        input: {
          type: "object",
          properties: {
            model: {
              type: "string",
              description: "Optional model ID to resolve to its quota pool and verdict.",
            },
          },
          additionalProperties: false,
        },
        execute: async (input: { model?: string }) => {
          const rows = await fetchUsage();
          const lines =
            rows.length > 0
              ? rows.map(
                  (row) => `${row.pool}\t${row.limit}\t${row.remaining}%\t${row.resets || "n/a"}`,
                )
              : ["agy reported no quota table; the gate cannot be applied in this state"];
          lines.push("", "model\tpool\tremaining\tverdict\ttimeout");
          for (const model of inventory.map((m) => m.id)) {
            const verdict = assessQuota(model, rows, config.usagePools, minRemaining, warnAt);
            const remaining = verdict.status === "unknown" ? "?" : `${verdict.remaining}%`;
            const pool = verdict.status === "unknown" ? "?" : verdict.pool;
            lines.push(`${model}\t${pool}\t${remaining}\t${verdict.status}\t${getTimeout(model)}s`);
          }
          if (input.model) {
            const verdict = assessQuota(input.model, rows, config.usagePools, minRemaining, warnAt);
            lines.push("", `requested \`${input.model}\`: ${usageNote(verdict)}`);
          }
          lines.push(
            "",
            minRemaining > 0
              ? `A call is refused when its binding pool's remaining percentage is under ${minRemaining}% (a spent pool at 0% is always refused).`
              : "A call is refused only when its binding pool has nothing left (0%); raise `minRemaining` in agy.jsonc to keep a reserve.",
            warnAt > 0
              ? `A call the model's own pool is under ${warnAt}% on proceeds with a warning.`
              : "Set `warnAt` in agy.jsonc to be warned before a model's own pool runs out.",
          );
          return { content: lines.join("\n") };
        },
      });

      editor.add({
        name: "agy_models",
        description:
          "List the models currently available to the agy tool (Google Gemini CLI), one `id\\tlabel` per line. Source of truth for the `model` argument.",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        execute: async () => {
          const live = await fetchModels();
          if (live.length === 0) {
            const fallback = inventory.map((m) => `${m.id}\t${m.label}`).join("\n");
            return { content: `agy models unavailable; cached inventory:\n${fallback}` };
          }
          const body = live.map((m) => `${m.id}\t${m.label}`).join("\n");
          return { content: body };
        },
      });
    });
  },
};
