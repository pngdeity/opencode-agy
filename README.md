# @pngdeity/opencode-agy

OpenCode V2 plugin exposing one-shot prompts (`agy`), quota-pool inspection (`agy_usage`), and model inventory (`agy_models`) for the Google Antigravity CLI (`agy`).

## Installation

```bash
opencode plugin add @pngdeity/opencode-agy
```

## Configuration

Configure via plugin `options` in `opencode.jsonc` or via `$XDG_CONFIG_HOME/opencode/agy.jsonc`:

```jsonc
{
  "plugins": [
    {
      "package": "@pngdeity/opencode-agy",
      "options": {
        "defaultModel": "",
        "minRemaining": 15,
        "warnAt": 25,
        "usagePools": {
          "gemini-4-argon": "Gemini 4 Argon",
          "gpt-oss": "Claude and GPT models",
          "claude": "Claude and GPT models",
          "gemini": "Gemini Models"
        }
      }
    }
  ]
}
```

Set `AGY_DISABLE=1` in the environment to disable all `agy` tools for a session.
