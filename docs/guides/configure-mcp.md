# Configure MCP

Expose a single project to an MCP client as the `lint_project` tool, over local stdio, with a fixed project root.

## What it assumes

- The package is installed (see [Install from this checkout](install-from-checkout.md)) and your client supports local stdio MCP servers.
- You have read the [trust model](../learn/trust-model.md): the operator, not the client, decides whether native checks are possible.
- You know what a result means: [exit codes](../learn/exit-codes.md) and [coverage semantics](../learn/coverage-semantics.md).

## Steps

### 1. Choose a trusted project root

The root must be a project directory: not your home directory, not a filesystem root, and not a path that changes identity under you. The server records the directory's device and inode at startup; if either changes, or the root resolves through a new symlink, the next call fails with `MCP project root changed; restart the server and verify project trust.`

### 2. Write the client configuration

Start policy-only. No analyzers are involved, so this is safe for any project:

```json
{
  "mcpServers": {
    "strict-lint": {
      "command": "/absolute/path/to/strict-lint",
      "args": ["--mcp", "/absolute/path/to/project"]
    }
  }
}
```

### 3. Optionally enable native checks for a trusted project

`--allow-native` extends the tool with the `static` profile, `changed`, `base`, and `doctor`. Append `--adapters /absolute/path/to/lint-adapters.json` to enable custom file-level analyzers as well; the config path is trusted at launch, never chosen by the client.

The `lint_project` tool returns compact reports. It starts policy-only and cannot change the project root. For a trusted local project, append `--allow-native` to enable static, changed, and doctor requests; optionally append `--adapters` and a trusted config path. Clients cannot select executables, install tools, invoke runtime tests, or enable native mode themselves. This is a local MCP server, not an HTTP service or a client for arbitrary remote MCP tools.

### 4. Call the tool

`tools/call` arguments (anything else is rejected with `additionalProperties: false`):

| Argument | Type | Available |
| --- | --- | --- |
| `profile` | `policy`, plus `static` with `--allow-native` | always |
| `path` | string, ≤ 4096 characters | always |
| `failOnAdvisory` | boolean | always |
| `changed` | boolean | with `--allow-native` |
| `base` | string, ≤ 4096 characters | with `--allow-native` |
| `doctor` | boolean | with `--allow-native` |

The result is one text block containing the [compact report](../reference/cli.md#compact-report), whose `exitCode` follows [exit codes](../learn/exit-codes.md). Transport notes: newline-delimited JSON-RPC over stdio only, messages above 64 KiB are discarded, and the server negotiates protocol versions `2025-11-25`, `2025-06-18`, or `2025-03-26`.

## Complete example

A raw session against this checkout, started as `strict-lint --mcp "$PWD"` with no other flags. Every line below is real output, with only the long lines kept at full length:

```text
→ {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"docs-example","version":"0"}}}
← {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"strict-lint","version":"0.3.1"}}}
→ {"jsonrpc":"2.0","method":"notifications/initialized"}
→ {"jsonrpc":"2.0","id":2,"method":"tools/list"}
← {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"lint_project","description":"Check files in the configured local project. Exit 2 means incomplete; exit 1 means findings gated or checks failed. Policy mode needs no linters. Doctor checks tool presence only.","inputSchema":{"type":"object","properties":{"profile":{"type":"string","enum":["policy"]},"path":{"type":"string","maxLength":4096},"failOnAdvisory":{"type":"boolean"}},"additionalProperties":false}}]}}
→ {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"lint_project","arguments":{"profile":"policy","path":"src/adapters.ts"}}}
← {"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"{\"schemaVersion\":1,\"checkedAt\":\"2027-01-02T05:13:41.568Z\",\"profile\":\"policy\",\"scope\":\"src/adapters.ts\",\"selection\":{\"mode\":\"all\",\"base\":null,\"noOp\":false},\"exitCode\":0,\"incomplete\":false,\"summary\":{\"files\":1,\"passed\":0,\"failed\":0,\"unavailable\":0,\"advisories\":0},\"notes\":[],\"gaps\":[],\"checks\":[],\"findings\":[],\"omittedChecks\":0,\"omittedFindings\":0}"}]}}
```

The tool call reports `exitCode: 0` for `src/adapters.ts`: one file selected, no advisories, no gaps. Calling it on the whole repository instead returns `exitCode: 2` with `gaps: ["policy_files_skipped"]` — incomplete coverage, not a failure, and the reason is in [coverage semantics](../learn/coverage-semantics.md).

You can reproduce the session from a shell:

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"docs-example","version":"0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"lint_project","arguments":{"profile":"policy","path":"src/adapters.ts"}}}' \
  | strict-lint --mcp /absolute/path/to/project
```

Next: the same server behind Pi — [Use Pi](use-pi.md) — or the same scan without a server: [Use the library toolkit](use-library-toolkit.md).
