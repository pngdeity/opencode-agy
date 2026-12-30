> All notable changes to this project are documented here. The format is
> [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project
> adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
>
> Entries are written when a version is released, not while it is being built:
> release notes are for the people reading them later. Group changes under
> `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, and `Security`, and
> write each as a user-visible statement rather than a commit subject.

## [Unreleased]

## [0.1.2] - 2026-12-30

### Fixed

- Run `agy models` and `agy --print /usage` asynchronously with a 15 s timeout
  instead of blocking the server event loop with `Bun.spawnSync`.
- Report the blocking `Gemini Models` account pool (and its 0% remaining) when
  it refuses a Gemini sub-pool call.
- Check `await file.exists()` instead of `file.size` when loading `agy.jsonc`.

## [0.1.1] - 2026-12-30

### Changed

- First CI release published via npm OIDC trusted publishing with provenance
  attestations.

## [0.1.0] - 2026-12-30

### Added

- OpenCode V2 plugin exposing `agy` (one-shot prompts with model-aware timeouts
  and quota-pool gating), `agy_usage`, and `agy_models`.
- Independent `Gemini Models` and `Claude and GPT models` quota-pool gating,
  handling empty-reset quota rows cleanly.

[Unreleased]: https://github.com/pngdeity/opencode-agy/compare/0.1.2...HEAD
[0.1.2]: https://github.com/pngdeity/opencode-agy/commits/main
[0.1.1]: https://github.com/pngdeity/opencode-agy/commits/main
[0.1.0]: https://github.com/pngdeity/opencode-agy/commits/main
