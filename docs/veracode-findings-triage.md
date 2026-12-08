# Veracode Pipeline Scan — Findings Triage

_Last updated: 2026-10-01. Source: first authenticated pipeline scan (run [29034887807](https://github.com/tomtom-international/tomtom-maps-mcp/actions/runs/29034887807), re-run of PR #222 after Dependabot secrets were added); addition from PR #268 (run [34202046149](https://github.com/tomtom-international/tomtom-maps-mcp/actions/runs/34202046149)); additions from PR #306 (run [36838740253](https://github.com/tomtom-international/tomtom-maps-mcp/actions/runs/36838740253)); additions from PR #319 and PR #313 (lambda renumbering, runs [37644451613](https://github.com/tomtom-international/tomtom-maps-mcp/actions/runs/37644451613) and [37899412789](https://github.com/tomtom-international/tomtom-maps-mcp/actions/runs/37899412789)); addition from PR #360 (run [48033529888](https://github.com/tomtom-international/tomtom-maps-mcp/actions/runs/48033529888))._

## Background

Until 2026-07-12 the Veracode pipeline scan had **never actually run** on this repository:

- **Dependabot PRs** failed with `Input required and not supplied: vid` — workflow runs triggered by `dependabot[bot]` only receive Dependabot secrets, and `VERACODE_API_ID`/`VERACODE_API_KEY` existed only as Actions secrets. Fixed by mirroring the secrets into the Dependabot store.
- **Internal PRs showed green checks that were false passes**: the then-current Actions-level credentials were rejected with `HTTP 401 Unauthorized`, the scan uploaded nothing, and `Veracode-pipeline-scan-action@v1.0.20` still exits 0. Any veracode "pass" that completed in ~30 s never scanned anything (verified on PRs #221 and #223). The Actions secrets were replaced with working credentials on 2026-07-12 — verified by the scan on PR #224 running end-to-end (`SCAN_STATUS: SUCCESS`, 14 findings with the new scan scope, reported non-blocking). The workflow now also fails explicitly when the scan produces no results, so a credential failure can never masquerade as a pass again.

The first real scan found **20 findings (13 Medium, 7 Low)**. They are triaged below.

## Triage summary

| # | Sev | CWE | Location | Verdict | Rationale |
|---|-----|-----|----------|---------|-----------|
| 1 | Med | CWE-201 | `src/indexHttp.ts:226` | False positive | 400 response echoes the (validated-against-allowlist) backend name; no sensitive data. |
| 2 | Med | CWE-201 | `src/indexHttp.ts:282` | Accepted | `/health` deliberately reports version/mode/backends. Standard health-endpoint disclosure. |
| 3 | Med | CWE-201 | `src/indexHttp.ts:292` | By design | OAuth Protected Resource Metadata endpoint — this disclosure is required by RFC 9728. |
| 4 | Med | CWE-201 | `src/auth/ulsApiKeyResolver.ts:71` | By design | The token-exchange call itself: sends the bearer token to the configured TomTom ULS endpoint over HTTPS. That is the auth flow. |
| 5 | Med | CWE-201 | `src/auth/auth.integration.test.ts:155` | Out of scope | Test code, never shipped. Removed from scan scope (`*.test.ts` excluded). |
| 6 | Med | CWE-201 | `ui/serve.ts:47` | Accepted (dev-only) | Local dev harness returns the MCP server URL to the local UI. |
| 7 | Med | CWE-201 | `ui/serve.ts:52` | **True positive — fix** | `/api/config` returns the full TomTom API key as JSON. Dev-only harness, but should be hardened the same way `tomtom-traffic-analytics-mcp` did (no wildcard CORS on the key-serving endpoint, pinned origin). Tracked as follow-up. |
| 8 | Med | CWE-80 | `ui/src/sandbox.ts:34` | By design | MCP Apps sandbox host: renders app HTML inside a sandboxed iframe. Origin is checked (`EXPECTED_HOST_ORIGIN`) and the `sandbox` attribute constrains execution — this is the sandbox architecture, not an injection sink. |
| 9 | Med | CWE-80 | `ui/src/sandbox.ts:58` | By design | Same as #8 (`doc.write(html)` into the sandboxed inner iframe). |
| 10 | Med | CWE-798 | `src/auth/auth.integration.test.ts:68` | False positive | `"Bearer not-a-jwt"` is a deliberately malformed token asserting a 401. Test code; removed from scan scope. |
| 11 | Med | CWE-918 | `scripts/build-mcpb.cjs:65` | Out of scope | Build-time download helper following redirects from pinned URLs; never runs in production. `scripts/` removed from scan scope. (Optional hardening: cap redirect depth.) |
| 12–13 | Med | CWE-312 | `scripts/generate-version.cjs:16,23` | False positive | Logs the package version at build time — not sensitive. Out of scan scope now. |
| 14 | Low | CWE-312 | `scripts/generate-version.cjs:25` | False positive | Same as above. |
| 15–17 | Low | CWE-312 | `ui/serve.ts:119-121` | Accepted (dev-only) | Startup banner prints server URL, backend, and a **masked** API key (`slice(0, 6) + "..."`). |
| 18 | Low | CWE-117 | `src/utils/logger.ts:66` | False positive | Pino structured logging: values are JSON-serialized, which neutralizes CR/LF log injection. |
| 19 | Low | CWE-117 | `ui/src/implementation.ts:48` | False positive | Browser-console log of the server URL in the dev UI. |
| 20 | Low | CWE-117 | `ui/src/index.tsx:1349` | False positive | `console.warn` of a connection failure in the dev UI. |

**Net result:** 1 true positive to fix (#7), 6 findings removed by scoping the scan to shipped code, the rest false positives / by-design / accepted dev-only behavior.

## Additions

| # | Sev | CWE | Location | Verdict | Rationale |
|---|-----|-----|----------|---------|-----------|
| 21 | Low | CWE-201 | `src/indexHttp.ts:347` | By design | OAuth Client ID Metadata Document endpoint (CIMD, PR #268) — a public identity document required to be world-readable, built from an allow-list spec with no secrets (`token_endpoint_auth_method: none`). Same category as #3. |
| 22 | Med | CWE-201 | `src/indexHttp.ts:272` | Accepted | The `/health` disclosure, same as #2. It re-keyed because `f51f39c` dropped `mode` and `backends` from the payload, changing the handler's `procedure_hash`, so the #2 entry stopped matching. The disclosure itself is unchanged (status and version). |
| 23 | Med | CWE-201 | `src/utils/http.ts`, `fetch()` | By design | The single `fetch` the three auth calls now share (PR #306). Supersedes #4 and the equivalent `tokenExchanger` / `mcpProjectResolver` entries, which keyed to their own enclosing functions and no longer match. Three by-design sinks consolidated into one reviewed call site; the exposure (a bearer token sent to the configured ULS endpoint over HTTPS) is unchanged. |
| 24 | Med | CWE-312 | `evals/review/rejudge.ts:328` | False positive | The judge-rejudging command prints its agreement summary and the path of the report it wrote: no key, token or personal data. Developer tooling under `evals/`, not shipped (PR #360). |

**Why these surfaced on an unrelated PR.** The baseline only gates `pull_request` runs. A `push` to `main` runs the Veracode *policy* scan instead, which does not read the baseline file, so a refactor that re-keys a baselined finding merges green and the mismatch lands on whichever PR runs next. #22 is `f51f39c` fallout caught by PR #306, not something that PR introduced.

**Renames re-key a finding.** Veracode's `function_prototype` embeds the function name, so moving `upstreamFetch` to `src/utils/http.ts` as `fetch` changes the prototype hash and #23 stops matching, the same way #22 and the three auth entries did. Expect the scan to report it as new once more and refresh the baseline from that run's artifact. Entry #23 is cited by function rather than by line for the same reason.

**So does a new route handler.** Veracode names the anonymous handlers in `indexHttp.ts` `lambda_N` in file order, so adding a handler above the metadata routes renumbers the ones below it. PR #319 did this: `/health` and the three OAuth metadata documents moved from `lambda_5`–`lambda_8` to `lambda_6`–`lambda_9` and were reported as new. They send the same public data, so their new entries were appended from that run's artifact. PR #313 did it again: a `sessionIdGenerator` callback and the `DELETE /mcp` handler landed above them, moving the four to `lambda_8`–`lambda_11`, and their entries were appended from run 37899412789. Every callback or handler added above the metadata routes repeats this. Naming those four handlers would give them keys that survive it.

**Dormant entries.** After the #306 merge the baseline still carries the pre-refactor entries for `ulsApiKeyResolver.resolveApiKey`, `TokenExchanger.exchangeToken`, `McpProjectResolver.send` and two `indexHttp.ts` lambdas. They match nothing today. They are kept deliberately: they cost nothing and keep suppressing if any of that code is reverted.

## Changes made in this PR

1. **Scan scope** — `scripts/`, `*.test.ts`, `node_modules/`, `dist/`, `coverage/` excluded from the scanned package so findings reflect shipped code.
2. **Baseline adopted, `fail_build: true`** — the 14 in-scope findings above are recorded in `veracode-pipeline-scan-baseline-file.json` (the `results.json` of the accepted scan on this PR) and passed via `baseline_file:`, so scans **block only on NEW findings**.
3. **No more silent false passes** — the job now fails when the scan produces no `results.json` (as happened during the 401 era), instead of reporting green.
4. **Full results artifact** — every PR scan uploads `results.json` as the `veracode-full-results` artifact for inspection and baseline refreshes.

### Refreshing the baseline

When a triaged finding is fixed (or line drift breaks baseline matching), download the `veracode-full-results` artifact from a scan run — the upload step runs even when the scan fails the build, which is exactly when a refresh is needed — and update `veracode-pipeline-scan-baseline-file.json` in a reviewed PR. Never regenerate the baseline automatically — that would silently absorb new findings.

**Merge into the baseline, do not replace it.** A scan does not always cover every module — a run may analyse only `src/` while the baseline also carries `ui/` and `logger` entries. Replacing the file with such a `results.json` drops those entries, and they resurface as *new* the next time a scan does reach them. Append the entries the baseline does not already have and leave the rest untouched.

Match on the `flaw_match` hashes rather than file and line. Veracode matches findings by those hashes, so an entry keeps matching after its line numbers shift, and a purely line-based comparison over-reports what needs adding.

Serialise with the escaping the Veracode tool uses (`&`, `<`, `>`, `'`, `=` as `\u0026`, `\u003c`, `\u003e`, `\u0027`, `\u003d`, two-space indent, no trailing newline). Re-encoding with a plain JSON writer rewrites every `display_text` and buries the real change in cosmetic churn; done correctly the diff is purely additive.

## Follow-ups

- [x] **Admin:** replace the Actions `VERACODE_API_ID`/`VERACODE_API_KEY` with working credentials — done 2026-07-12, verified by the end-to-end scan on PR #224.
- [x] Adopt a Veracode **baseline file** and restore `fail_build: true` so only *new* findings block PRs — done in this PR.
- [ ] Fix #7: harden `ui/serve.ts` `/api/config` (mirror traffic-analytics: no wildcard CORS on the key-serving endpoint, pinned origin). When fixed, refresh the baseline to drop the entry.
- [ ] Optional: cap redirect depth in `scripts/build-mcpb.cjs` `download()`.
