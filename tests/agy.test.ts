import { afterEach, describe, expect, test } from "bun:test";
import agy, {
  assessQuota,
  buildArgs,
  gateMessage,
  getTimeout,
  normalizeConfigObject,
  options,
  parseConfig,
  parseModels,
  parseUsage,
  stripComments,
  usagePoolFor,
  warnMessage,
} from "../src/index";

describe("stripComments", () => {
  test("removes a line comment", () => {
    expect(stripComments('{\n  "a": 1 // note\n}')).toBe('{\n  "a": 1 \n}');
  });

  test("removes a block comment", () => {
    expect(stripComments('{ /* note */ "a": 1 }')).toBe('{  "a": 1 }');
  });

  test("does not strip a // that lives inside a string", () => {
    expect(stripComments('{"u": "http://x"}')).toBe('{"u": "http://x"}');
  });

  test("drops a trailing comma before a closing brace", () => {
    expect(stripComments('{"a": 1,}')).toBe('{"a": 1}');
  });
});

describe("parseConfig", () => {
  test("reads a JSONC defaultModel through comments and trailing commas", () => {
    const text = '{\n  // the model\n  "defaultModel": "claude-opus-5-5-high",\n}';
    expect(parseConfig(text)).toEqual({
      defaultModel: "claude-opus-5-5-high",
      usagePools: {},
      minRemaining: 0,
      warnAt: 0,
    });
  });

  test("trims surrounding whitespace on the model id", () => {
    expect(parseConfig('{"defaultModel": "  flash-high  "}')).toEqual({
      defaultModel: "flash-high",
      usagePools: {},
      minRemaining: 0,
      warnAt: 0,
    });
  });

  test("an empty string stays the unset sentinel", () => {
    expect(parseConfig('{"defaultModel": ""}')).toEqual({
      defaultModel: "",
      usagePools: {},
      minRemaining: 0,
      warnAt: 0,
    });
  });

  test("a non-string defaultModel coerces to unset", () => {
    expect(parseConfig('{"defaultModel": 42}')).toEqual({
      defaultModel: "",
      usagePools: {},
      minRemaining: 0,
      warnAt: 0,
    });
  });

  test("malformed JSON falls back to unset rather than throwing", () => {
    expect(parseConfig("{ not json")).toEqual({
      defaultModel: "",
      usagePools: {},
      minRemaining: 0,
      warnAt: 0,
    });
  });

  test("empty input falls back to unset", () => {
    expect(parseConfig("")).toEqual({
      defaultModel: "",
      usagePools: {},
      minRemaining: 0,
      warnAt: 0,
    });
  });

  test("normalizeConfigObject merges plugin options over file config", () => {
    const base = parseConfig('{"defaultModel": "flash-high", "minRemaining": 15, "warnAt": 25}');
    expect(normalizeConfigObject({ minRemaining: 20 }, base)).toEqual({
      defaultModel: "flash-high",
      usagePools: {},
      minRemaining: 20,
      warnAt: 25,
    });
  });
});

describe("parseModels", () => {
  test("parses id-tab-label rows", () => {
    const text = "gemini-3.8-flash-high\tGemini 3.8 Flash (High)\nclaude-opus-5-5-high\tOpus";
    expect(parseModels(text)).toEqual([
      { id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)" },
      { id: "claude-opus-5-5-high", label: "Opus" },
    ]);
  });

  test("skips blank and whitespace-only lines", () => {
    expect(parseModels("\n  \nfoo\tFoo\n")).toEqual([{ id: "foo", label: "Foo" }]);
  });

  test("rejects an id containing a space", () => {
    expect(parseModels("bad id\tLabel\ngood\tGood")).toEqual([{ id: "good", label: "Good" }]);
  });

  test("rejects a row with no label", () => {
    expect(parseModels("noLabel\t\nok\tOK")).toEqual([{ id: "ok", label: "OK" }]);
  });

  test("keeps a label that itself contains a tab", () => {
    expect(parseModels("id\tfoo\tbar")).toEqual([{ id: "id", label: "foo\tbar" }]);
  });

  test("tolerates a trailing CR on the line", () => {
    expect(parseModels("id\tLabel\r\n")).toEqual([{ id: "id", label: "Label" }]);
  });

  test("empty input yields an empty inventory", () => {
    expect(parseModels("")).toEqual([]);
  });
});

describe("getTimeout", () => {
  test("an explicit timeout always wins", () => {
    expect(getTimeout("claude-opus-5-5-high", 10)).toBe(10);
  });

  test("no model falls to the default", () => {
    expect(getTimeout(undefined)).toBe(120);
  });

  test("a tiered family resolves by tier", () => {
    expect(getTimeout("gemini-4-neon-low")).toBe(60);
    expect(getTimeout("gemini-4-neon-medium")).toBe(90);
    expect(getTimeout("gemini-4-neon-high")).toBe(120);
    expect(getTimeout("gemini-4-neon-xhigh")).toBe(180);
    expect(getTimeout("gemini-4-carbon-low")).toBe(60);
    expect(getTimeout("gemini-4-carbon-medium")).toBe(90);
    expect(getTimeout("gemini-4-carbon-high")).toBe(120);
    expect(getTimeout("gemini-helium-low")).toBe(30);
    expect(getTimeout("gemini-helium-medium")).toBe(45);
    expect(getTimeout("gemini-helium-high")).toBe(60);
    expect(getTimeout("gemini-helium-xhigh")).toBe(90);
    expect(getTimeout("gemini-4-hydrogen-low")).toBe(45);
    expect(getTimeout("gemini-4-hydrogen-medium")).toBe(60);
    expect(getTimeout("gemini-4-hydrogen-high")).toBe(90);
    expect(getTimeout("gemini-4-hydrogen-xhigh")).toBe(120);
  });

  test("a tierless family resolves to its base", () => {
    expect(getTimeout("gemini-pro-orchestrator-neon")).toBe(150);
    expect(getTimeout("gemini-pro-orchestrator")).toBe(150);
    expect(getTimeout("claude-opus-5-5-high")).toBe(150);
    expect(getTimeout("gpt-oss-120b-medium")).toBe(90);
  });

  test("an unknown family falls to the default", () => {
    expect(getTimeout("gemini-9-quasar-high")).toBe(120);
  });
});

describe("buildArgs", () => {
  test("an explicit model wins over the default", () => {
    expect(buildArgs({ prompt: "hi", model: "flash-high" }, "opus-high")).toContain("--model");
    expect(buildArgs({ prompt: "hi", model: "flash-high" }, "opus-high")).toContain("flash-high");
  });

  test("the configured default is used when no model is given", () => {
    const args = buildArgs({ prompt: "hi" }, "opus-high");
    expect(args[args.indexOf("--model") + 1]).toBe("opus-high");
  });

  test("no model anywhere omits --model entirely", () => {
    expect(buildArgs({ prompt: "hi" }, "")).not.toContain("--model");
  });

  test("the directory becomes --add-dir only when known", () => {
    expect(buildArgs({ prompt: "hi" }, "", "/work")).toContain("/work");
    expect(buildArgs({ prompt: "hi" }, "", null)).not.toContain("--add-dir");
  });

  test("the resolved timeout is rendered with an s suffix", () => {
    const args = buildArgs({ prompt: "hi", model: "claude-opus-5-5-high" }, "");
    expect(args[args.indexOf("--print-timeout") + 1]).toBe("150s");
  });

  test("an explicit timeout overrides the model-aware default", () => {
    const args = buildArgs({ prompt: "hi", model: "claude-opus-5-5-high", timeout: 20 }, "");
    expect(args[args.indexOf("--print-timeout") + 1]).toBe("20s");
  });

  test("the prompt is passed verbatim after --print", () => {
    const args = buildArgs({ prompt: "a\nb" }, "");
    expect(args[args.indexOf("--print") + 1]).toBe("a\nb");
  });
});

describe("parseConfig quota fields", () => {
  test("keeps usagePools entries that name a pool", () => {
    const text = '{"usagePools": {"quasar": "Gemini Models", "empty": "  "}}';
    expect(parseConfig(text).usagePools).toEqual({ quasar: "Gemini Models" });
  });

  test("a non-object usagePools is ignored", () => {
    expect(parseConfig('{"usagePools": ["a", "b"]}').usagePools).toEqual({});
  });

  test("an integer minRemaining is honoured", () => {
    expect(parseConfig('{"minRemaining": 15}').minRemaining).toBe(15);
  });

  test("an integer warnAt is honoured", () => {
    expect(parseConfig('{"warnAt": 20}').warnAt).toBe(20);
  });

  test("out-of-range and non-integer minimums fall to zero", () => {
    expect(parseConfig('{"minRemaining": 101}').minRemaining).toBe(0);
    expect(parseConfig('{"minRemaining": -1}').minRemaining).toBe(0);
    expect(parseConfig('{"minRemaining": 2.5}').minRemaining).toBe(0);
    expect(parseConfig('{"minRemaining": "30"}').minRemaining).toBe(0);
  });

  test("out-of-range and non-integer warnings fall to zero", () => {
    expect(parseConfig('{"warnAt": 101}').warnAt).toBe(0);
    expect(parseConfig('{"warnAt": -1}').warnAt).toBe(0);
    expect(parseConfig('{"warnAt": 2.5}').warnAt).toBe(0);
    expect(parseConfig('{"warnAt": "30"}').warnAt).toBe(0);
  });
});

const USAGE = [
  "Gemini Models\tWeekly Limit Remaining\t97%\t2026-10-24T01:29:23Z",
  "Gemini Models\tFive Hour Limit Remaining\t95%\t2026-10-17T06:29:23Z",
  "Claude and GPT models\tWeekly Limit Remaining\t100%\t2026-10-24T05:53:33Z",
  "Claude and GPT models\tFive Hour Limit Remaining\t100%\t2026-10-17T10:53:33Z",
  "Gemini 4 Argon\tGemini 4 Argon Weekly Limit\t87%\t2026-10-24T01:23:18Z",
].join("\n");

describe("parseUsage", () => {
  test("parses padded pool/limit/percentage/reset rows", () => {
    const rows = parseUsage(USAGE);
    expect(rows).toHaveLength(5);
    expect(rows[4]).toEqual({
      pool: "Gemini 4 Argon",
      limit: "Gemini 4 Argon Weekly Limit",
      remaining: 87,
      resets: "2026-10-24T01:23:18Z",
    });
  });

  test("tolerates CRLF and surrounding spaces", () => {
    const rows = parseUsage(" Gemini Models \t Weekly \t 42% \t 2026-01-01 \r\n");
    expect(rows).toEqual([
      { pool: "Gemini Models", limit: "Weekly", remaining: 42, resets: "2026-01-01" },
    ]);
  });

  test("skips a row without a percentage", () => {
    expect(parseUsage("Pool\tLimit\tnone\t2026-01-01")).toEqual([]);
  });

  test("skips a percentage outside 0..100", () => {
    expect(parseUsage("Pool\tLimit\t150%\t2026-01-01")).toEqual([]);
    expect(parseUsage("Pool\tLimit\t-5%\t2026-01-01")).toEqual([]);
  });

  test("preserves a 100% row with an empty reset time", () => {
    expect(parseUsage("Claude and GPT models\tWeekly Limit Remaining\t100%\t")).toEqual([
      {
        pool: "Claude and GPT models",
        limit: "Weekly Limit Remaining",
        remaining: 100,
        resets: "",
      },
    ]);
  });

  test("skips short and blank lines", () => {
    expect(parseUsage("\nPool\tLimit\n")).toEqual([]);
  });
});

describe("usagePoolFor", () => {
  test("Gemini models share Gemini Models unless overridden", () => {
    expect(usagePoolFor("gemini-4-neon-high", {})).toBe("Gemini Models");
    expect(usagePoolFor("gemini-helium-high", {})).toBe("Gemini Models");
    expect(usagePoolFor("gemini-4-carbon-high", {})).toBe("Gemini Models");
    expect(usagePoolFor("gemini-4-hydrogen-high", {})).toBe("Gemini Models");
  });

  test("Claude and GPT models share one pool", () => {
    expect(usagePoolFor("claude-opus-5-5-high", {})).toBe("Claude and GPT models");
    expect(usagePoolFor("gpt-oss-120b-medium", {})).toBe("Claude and GPT models");
  });

  test("a config override wins over the rule table", () => {
    expect(usagePoolFor("gemini-4-neon-high", { neon: "Gemini Custom" })).toBe("Gemini Custom");
  });

  test("an unknown family and an unset model resolve to null", () => {
    expect(usagePoolFor("mistral-large", {})).toBeNull();
    expect(usagePoolFor(undefined, {})).toBeNull();
  });
});

describe("assessQuota", () => {
  const rows = parseUsage(USAGE);

  test("Claude and GPT models remain ready when Gemini Models is spent", () => {
    const spentGemini = parseUsage(
      [
        "Gemini Models\tWeekly Limit Remaining\t0%\t2027-01-06T17:17:21Z",
        "Gemini Models\tFive Hour Limit Remaining\t0%\t2026-12-30T20:03:00Z",
        "Claude and GPT models\tWeekly Limit Remaining\t100%\t",
        "Claude and GPT models\tFive Hour Limit Remaining\t100%\t",
      ].join("\n"),
    );
    expect(assessQuota("claude-opus-5-5-high", spentGemini, {}, 0)).toEqual({
      status: "ready",
      pool: "Claude and GPT models",
      limit: "Weekly Limit Remaining",
      remaining: 100,
      resets: "",
    });
    expect(assessQuota("claude-sonnet-5-5-high", spentGemini, {}, 0).status).toBe("ready");
    expect(assessQuota("gemini-4-neon-high", spentGemini, {}, 0).status).toBe("blocked");
  });

  test("a comfortable pool is ready and names its binding row", () => {
    expect(assessQuota("gemini-4-neon-high", rows, {}, 0)).toEqual({
      status: "ready",
      pool: "Gemini Models",
      limit: "Five Hour Limit Remaining",
      remaining: 95,
      resets: "2026-10-17T06:29:23Z",
    });
  });

  test("the tighter of the own and account-wide rows binds", () => {
    const tight = parseUsage(`${USAGE}\nGemini Models\tWeekly Limit Remaining\t9%\tsoon`);
    const verdict = assessQuota("gemini-4-neon-high", tight, {}, 0);
    expect(verdict.status).toBe("ready");
    expect(verdict.status !== "unknown" && verdict.remaining).toBe(9);
  });

  test("a pool below the minimum is blocked", () => {
    const spent = parseUsage(`${USAGE}\nGemini Custom\tWeekly Limit\t0%\tsoon`);
    expect(assessQuota("gemini-4-neon-high", spent, { neon: "Gemini Custom" }, 0).status).toBe(
      "blocked",
    );
  });

  test("a raised minimum refuses a pool that would otherwise be ready", () => {
    expect(assessQuota("gemini-4-neon-high", rows, {}, 96).status).toBe("blocked");
  });

  test("the model's own pool under the warn line warns but does not refuse", () => {
    const tired = parseUsage(`${USAGE}\nGemini Custom\tWeekly Limit\t12%\tsoon`);
    expect(assessQuota("gemini-4-neon-high", tired, { neon: "Gemini Custom" }, 0, 20).status).toBe(
      "warn",
    );
    expect(assessQuota("gemini-4-neon-high", tired, { neon: "Gemini Custom" }, 0, 0).status).toBe(
      "ready",
    );
  });

  test("the account pool under the floor refuses even when the model's pool is full", () => {
    const dry = parseUsage(`${USAGE}\nGemini Models\tFive Hour Limit Remaining\t0%\tsoon`);
    const verdict = assessQuota("gemini-4-neon-high", dry, {}, 0, 20);
    expect(verdict.status).toBe("blocked");
    expect(verdict.status !== "unknown" && verdict.pool).toBe("Gemini Models");
  });

  test("a Gemini sub-pool is still blocked when Gemini Models is spent", () => {
    const dry = parseUsage(
      [
        "Gemini Models\tFive Hour Limit Remaining\t0%\tsoon",
        "Gemini Custom\tWeekly Limit\t80%\tlater",
      ].join("\n"),
    );
    const verdict = assessQuota("gemini-4-neon-high", dry, { neon: "Gemini Custom" }, 0, 20);
    expect(verdict.status).toBe("blocked");
    if (verdict.status !== "blocked") throw new Error("expected a blocked verdict");
    expect(verdict.pool).toBe("Gemini Models");
    expect(verdict.remaining).toBe(0);
  });

  test("the account pool under the warn line warns", () => {
    const thin = parseUsage(`${USAGE}\nGemini Models\tFive Hour Limit Remaining\t8%\tsoon`);
    expect(assessQuota("gemini-4-neon-high", thin, {}, 0, 20).status).toBe("warn");
    expect(assessQuota("gemini-4-neon-high", thin, {}, 0, 5).status).toBe("ready");
  });

  test("a model row at the floor refuses even with the warn line raised", () => {
    const spent = parseUsage(`${USAGE}\nGemini Custom\tWeekly Limit\t5%\tsoon`);
    expect(assessQuota("gemini-4-neon-high", spent, { neon: "Gemini Custom" }, 10, 20).status).toBe(
      "blocked",
    );
  });

  test("an empty table is unknown, never a refusal", () => {
    expect(assessQuota("gemini-4-neon-high", [], {}, 0).status).toBe("unknown");
  });

  test("a model matching no pool is unknown and says how to fix it", () => {
    const verdict = assessQuota("mistral-large", rows, {}, 0);
    expect(verdict.status).toBe("unknown");
    expect(verdict.status === "unknown" && verdict.reason).toContain("usagePools");
  });

  test("an unresolved model is unknown and asks for one", () => {
    const verdict = assessQuota(undefined, rows, {}, 0);
    expect(verdict.status === "unknown" && verdict.reason).toContain("pass `model`");
  });

  test("a named pool with no row is unknown, not a crash", () => {
    const partial = parseUsage("Claude and GPT models\tWeekly Limit Remaining\t100%\tsoon");
    const verdict = assessQuota("gemini-4-neon-high", partial, {}, 0);
    expect(verdict.status).toBe("unknown");
    expect(verdict.status === "unknown" && verdict.reason).toContain("Gemini Models");
  });
});

describe("options", () => {
  const catalogue = [
    { id: "gemini-4-neon-high", label: "Neon" },
    { id: "claude-sonnet-5-5-high", label: "Sonnet" },
  ];

  test("lists open pools and the models that are callable now", () => {
    const rows = parseUsage(USAGE);
    const lines = options(catalogue, rows, {}, 0);
    expect(lines).toContain(
      "Pools with room: Gemini Models (95%), Claude and GPT models (100%), Gemini 4 Argon (87%).",
    );
    expect(lines).toContain("Models callable now: gemini-4-neon-high, claude-sonnet-5-5-high.");
  });

  test("says plainly when nothing is callable", () => {
    const spent = parseUsage(
      "Gemini Models\tFive Hour Limit Remaining\t0%\tsoon\n" +
        "Claude and GPT models\tWeekly Limit Remaining\t0%\tsoon",
    );
    const lines = options(catalogue, spent, {}, 0);
    expect(lines).toContain("No pool has room.");
    expect(lines).toContain("No catalogue model is callable now.");
    expect(lines).toContain("Refused (own pool under the minimum)");
  });
});

describe("gateMessage", () => {
  test("names the binding row, the fallbacks, and the escape hatch", () => {
    const rows = parseUsage(`${USAGE}\nGemini Models\tFive Hour Limit Remaining\t0%\tsoon`);
    const verdict = assessQuota("gemini-4-neon-high", rows, {}, 0);
    if (verdict.status !== "blocked") throw new Error("expected a blocked verdict");
    const message = gateMessage(
      "gemini-4-neon-high",
      "gemini-4-neon-high",
      verdict,
      [{ id: "gemini-4-neon-high", label: "Neon" }],
      rows,
      {},
      0,
    );
    expect(message).toContain("agy refused: Gemini Models has 0%");
    expect(message).toContain("Requested model: gemini-4-neon-high.");
    expect(message).toContain("skip_quota_gate: true");
  });

  test("attributes the pool to the configured default when none was named", () => {
    const rows = parseUsage(`${USAGE}\nGemini Models\tFive Hour Limit Remaining\t0%\tsoon`);
    const verdict = assessQuota("gemini-4-neon-high", rows, {}, 0);
    if (verdict.status !== "blocked") throw new Error("expected a blocked verdict");
    const message = gateMessage(undefined, "gemini-4-neon-high", verdict, [], rows, {}, 0);
    expect(message).toContain("the configured default `gemini-4-neon-high` was resolved");
  });

  test("omits reset suffix when resets is empty", () => {
    const rows = parseUsage("Claude and GPT models\tWeekly Limit Remaining\t0%\t");
    const verdict = assessQuota("claude-sonnet-5-5-high", rows, {}, 0);
    if (verdict.status !== "blocked") throw new Error("expected a blocked verdict");
    const message = gateMessage(
      "claude-sonnet-5-5-high",
      "claude-sonnet-5-5-high",
      verdict,
      [],
      rows,
      {},
      0,
    );
    expect(message).not.toContain("resets ");
  });
});

describe("warnMessage", () => {
  test("names the pool and says the call proceeded", () => {
    const rows = parseUsage(`${USAGE}\nGemini Models\tFive Hour Limit Remaining\t12%\tsoon`);
    const verdict = assessQuota("gemini-4-neon-high", rows, {}, 0, 20);
    if (verdict.status !== "warn") throw new Error("expected a warn verdict");
    const message = warnMessage(verdict);
    expect(message).toContain("Gemini Models has 12%");
    expect(message).toContain("the call proceeded");
  });
});

describe("setup gate", () => {
  const originalPath = process.env.PATH;
  const originalDisable = process.env.AGY_DISABLE;

  afterEach(() => {
    process.env.PATH = originalPath;
    if (originalDisable === undefined) delete process.env.AGY_DISABLE;
    else process.env.AGY_DISABLE = originalDisable;
  });

  test("AGY_DISABLE=1 registers no tools and spawns no `agy models`", async () => {
    process.env.AGY_DISABLE = "1";
    process.env.PATH = "/nonexistent";
    const added: string[] = [];
    await agy.setup({
      tool: {
        transform: (fn: (editor: any) => void) => fn({ add: (s: any) => added.push(s.name) }),
      },
    });
    expect(added).toEqual([]);
  });

  test("agy registers its three tools when the gate is absent", async () => {
    process.env.AGY_DISABLE = "0";
    process.env.PATH = "/nonexistent";
    const added: string[] = [];
    await agy.setup({
      tool: {
        transform: (fn: (editor: any) => void) => fn({ add: (s: any) => added.push(s.name) }),
      },
    });
    expect(added.sort()).toEqual(["agy", "agy_models", "agy_usage"]);
  });
});
