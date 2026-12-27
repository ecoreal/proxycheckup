<div align="center">

# proxycheckup

**一条命令静态体检你的代理环境变量与配置文件——零网络请求，零依赖。**

[![CI](https://github.com/ecoreal/proxycheckup/actions/workflows/ci.yml/badge.svg)](https://github.com/ecoreal/proxycheckup/actions/workflows/ci.yml)
![tests](https://img.shields.io/badge/tests-92%20passing-brightgreen)
![node](https://img.shields.io/badge/node-%3E%3D18.17-blue)
![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![license](https://img.shields.io/badge/license-MIT-blue)

[English](README.md) | 简体中文

</div>

`proxycheckup` 检查你的 shell 和项目里已经存在的代理配置：环境变量（`HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`、`NO_PROXY` 及其大小写变体）、`.npmrc` 和 `.git/config`，并报告它们之间互相矛盾的地方。它是纯静态检查：从不发起网络请求，从不调用 `git`，也从不读取你未指定的任何路径。

## 为什么需要它

代理配置出错时很少会大声报错，而是悄悄地出问题：`HTTP_PROXY` 与 `http_proxy` 指向不同端点、代理 URL 少了协议前缀、代理端点误用 `https://` 前缀、`.npmrc` 与环境变量各说各话、`NO_PROXY` 里的条目被工具默默忽略，或者 Node 版本的内置 `fetch` 根本不读代理变量。`proxycheckup` 用一条离线命令把这些问题以 pass/warn/fail 三级清单列出来。

针对"代理配置"这个具体场景，常见做法的覆盖面对比：

| | 检查对象 | 可离线 | 跨文件矛盾 | NO_PROXY 语义 | 每条发现附修复建议 |
| --- | --- | :---: | :---: | :---: | :---: |
| **proxycheckup** | 代理环境变量、`.npmrc`、`.git/config`、Node `fetch` 行为 | ✔ | ✔ | ✔（`--host` 模拟） | ✔ 每条发现都带 `fix` |
| 手工排查（`env \| grep -i proxy`、`cat .npmrc`、`git config --get http.proxy`） | 全部——靠眼睛 | ✔ | 手动比对 | 手动比对 | — |
| `npm config list` / `npm doctor` | 仅 npm 自身的生效配置；`doctor` 还会探测 registry | `doctor` 需要网络 | ✘（只看 npm 一侧） | ✘ | ✘ |
| `curl -v <url>` | 走当前代理的一次真实请求 | 需要网络 | ✘（测的是一次请求，不是整套配置） | 应用规则，但不审计规则 | ✘ |
| [dotenv-linter](https://github.com/dotenv-linter/dotenv-linter) | `.env` 文件语法 | ✔ | ✘（仅限 `.env`） | ✘ | 部分可自动修复 |

此表只描述各项目文档中声明的功能范围，用于快速定位差异，不构成优劣评价。

## 安装

```sh
# 不安装直接运行：
npx github:ecoreal/proxycheckup   # straight from Git — works today
```

也可以全局安装，或在源码目录中直接运行：

```sh
npm install -g github:ecoreal/proxycheckup   # 提供 `proxycheckup` 命令
node bin/proxycheckup.js      # 在 git 检出目录中运行
```

要求 Node >= 18.17。零依赖——`npx` 除包本身外不下载任何东西。

## 用法

```sh
proxycheckup [options]
```

| 选项 | 说明 |
| --- | --- |
| `--help`、`-h` | 打印用法并退出。 |
| `--version` | 打印版本号并退出。 |
| `--json` | 输出字段稳定的机器可读 JSON 报告。 |
| `--host <hostname>` | 模拟该主机名的 `NO_PROXY` 匹配，并解释命中原因。 |
| `--node-version <x.y.z>` | 按给定版本号评估 Node 内置 fetch 的代理行为（默认取当前运行版本）。 |
| `--config <path>` | 检查该目录（其 `.npmrc` 与 `.git/config`）或显式指定的 `.npmrc` 文件，替代当前目录。 |

### 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 没有 fail 级发现（允许 warn）。 |
| `1` | 存在至少一条 fail 级发现。 |
| `2` | 用法错误（未知选项、缺参数、`--node-version` 格式不合法）。 |

因此可以直接挂到 CI 或 pre-commit 钩子上：

```sh
proxycheckup --json || echo "代理配置存在 fail 级问题"
```

## 输出示例

真实运行输出，用 `…` 省略部分行。该项目 `.npmrc` 中有 `proxy=http://proxy.corp.example:3128`，`.git/config` 中有 `http.proxy = socks5://gate.example.internal:1080`，shell 导出了 `HTTP_PROXY=http://proxy.corp.example:3128`、`http_proxy=http://other.corp.example:8080`、`HTTPS_PROXY=proxy.corp.example:3128`、`NO_PROXY=localhost, .internal.example.com, *.oops.example.com`：

```console
$ proxycheckup
proxycheckup v0.1.0 — static health check for proxy configuration (no network requests made)

Node: v24.14.1 — built-in fetch can honor HTTP(S)_PROXY/NO_PROXY (opt in with NODE_USE_ENV_PROXY=1)

Scanned files:
  .npmrc: /tmp/demo-project/.npmrc
  .git/config: /tmp/demo-project/.git/config

Checks:
  ✘ fail  env.case-mismatch — HTTP_PROXY/http_proxy: the same variable is written twice with different values (HTTP_PROXY="http://proxy.corp.example:3128" vs http_proxy="http://other.corp.example:8080"); tools pick different variants, so behavior is unpredictable.
      fix: Keep only one case variant, or set every variant to the same value.
  ✔ pass  env.empty-value — no proxy env var is set to an empty (or whitespace-only) value
  ✘ fail  env.missing-scheme — HTTPS_PROXY is set to "proxy.corp.example:3128" without a URL scheme; some tools assume http://, others reject the value outright.
      fix: Use a full URL, e.g. http://proxy.corp.example:3128.
  ⚠ warn  noproxy.invalid-entry — NO_PROXY entry "*.oops.example.com" is not a valid host matcher: a wildcard is only allowed as the standalone entry "*". Tools usually ignore such entries, so traffic may bypass the proxy unexpectedly.
      fix: Fix or remove "*.oops.example.com" — valid forms are "*", "host", ".host" and "host:port".
  ⚠ warn  npmrc.env-mismatch — .npmrc proxy ("http://proxy.corp.example:3128") disagrees with http_proxy ("http://other.corp.example:8080"); npm will use the .npmrc value while other tools follow the environment.
      fix: Make both sides identical, or remove the side you do not want.
  ⚠ warn  gitconfig.npmrc-mismatch — git http.proxy ("socks5://gate.example.internal:1080") disagrees with .npmrc proxy ("http://proxy.corp.example:3128").
      fix: Use the same proxy endpoint in both files.
  …
  ✔ pass  node.fetch-proxy — Node v24.14.1 can honor HTTP(S)_PROXY/NO_PROXY in built-in fetch (NODE_USE_ENV_PROXY=1 enables it on v22.21.0+ and v24+; NO_PROXY is respected when enabled)

Summary: 9 pass, 5 warn, 2 fail
```

`--host` 解释某个主机名为何会（或不会）绕过代理（规则取自生效的 `NO_PROXY`；shell 中没有时取 `.npmrc noproxy`）：

```console
$ proxycheckup --host sub.internal.example.com
NO_PROXY simulation for "sub.internal.example.com" (rules from NO_PROXY):
  rules:
    - localhost
    - .internal.example.com
  result: MATCH — suffix match: "sub.internal.example.com" ends with ".internal.example.com"
  traffic: this host bypasses the proxy

Summary: 13 pass, 2 warn, 0 fail
```

完整的选项说明只需一条命令：

```console
$ proxycheckup --help
proxycheckup v0.1.0 — one-command static health check for proxy configuration.
Zero network requests, zero dependencies.

Usage:
  proxycheckup [options]

Options:
  --help                  Show this help and exit.
  --version               Print the version and exit.
  --json                  Emit a stable, machine-readable JSON report.
  --host <hostname>       Simulate NO_PROXY matching for this hostname and explain the result.
  --node-version <x.y.z>  Evaluate Node's fetch proxy behavior as if running this version
                          (default: the running process.version).
  --config <path>         Inspect this directory (its .npmrc and .git/config) or an explicit
                          .npmrc file, instead of the current directory.

What is checked:
  - proxy env vars (HTTP_PROXY/HTTPS_PROXY/ALL_PROXY/NO_PROXY, any case): conflicting
    case variants, empty values, missing URL scheme, https:// misuse on the proxy
    endpoint, ALL_PROXY disagreements, SOCKS endpoints on HTTP(S)_PROXY
  - NO_PROXY syntax plus per-host suffix-match simulation via --host
  - .npmrc proxy / https-proxy / noproxy vs the environment
  - .git/config [http] proxy vs .npmrc and the environment
  - Node version: when built-in fetch honors proxy env vars (v22.21.0+ or v24+, nodejs/node#57165)

Exit codes:
  0  no fail-level findings
  1  at least one fail-level finding
  2  usage error (unknown option, missing value, invalid --node-version)

Examples:
  proxycheckup
  proxycheckup --json
  proxycheckup --host build.internal.example.com
  proxycheckup --node-version 20.19.0 --config ./fixtures/project
```

## 检查范围

只看四个面，别无其他：

1. **代理环境变量**——`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY` 的任意大小写变体，包括互相矛盾的双写。
2. **`.npmrc`**——只取 `proxy`、`https-proxy`、`noproxy` 三个键（以及其中的 `${VAR}` 占位符；行内 `#`/`;` 注释按 npm 的语义剥离）。
3. **`.git/config`**——只取 `[http] proxy`（`[http "…"]` 的 per-URL 覆盖项只记录不参与比对；行内注释按 git 的语义剥离）。
4. **Node 版本**——内置 `fetch` 何时能读取代理环境变量。

路径默认为 `./.npmrc` 与 `./.git/config`，可用 `--config` 指向别处。绝不读取你的用户主目录。

### 检查内容

#### 环境变量

- `HTTP_PROXY`/`http_proxy`（`HTTPS_PROXY`、`ALL_PROXY`、`NO_PROXY` 同理）双写且值不同 → **fail**
- 变量被设为空字符串 → **warn**
- 代理 URL 缺少协议前缀（如 `proxy.corp.example:3128`）→ **fail**
- 代理 URL 完全无法解析 → **fail**
- 代理端点误用 `https://` 前缀——代理变量里的 scheme 描述的是"如何连到代理"，而不是"代理哪种流量" → **warn**
- `ALL_PROXY` 与 `HTTP_PROXY`/`HTTPS_PROXY` 值矛盾 → **warn**
- `HTTP(S)_PROXY` 指向 SOCKS 端点 → **warn**

#### NO_PROXY

- 逐条语法审计：`*`、`host`、`.host`、`host:port`，逗号/空白分隔。非法条目通常被工具直接忽略，这正是隐患所在 → **warn**
- `--host a.example.com` 模拟该主机名命中哪条规则，并解释后缀匹配语义：`example.com` 命中 `a.example.com`（按点分边界），但永远不会命中 `badexample.com`。

#### 跨文件一致性

- `.npmrc` 的 `proxy` / `https-proxy` / `noproxy` 与环境变量对比：值矛盾与配置漂移（一方设置、另一方缺失）→ **warn**
- `.git/config` 的 `[http] proxy` 与 `.npmrc` 及环境变量对比 → **warn**
- 范围说明：per-URL 覆盖项——`[http "https://…"]` 小节下的键——是作用域受限的设置，不是全局值（已对照 git 验证：`git config --get http.proxy` 解析到的是全局值）。proxycheckup 只比对全局 `[http] proxy`；per-URL 键会解析进 `overrides` 列表，但不会触发任何发现。

#### Node 版本行为

- 低于支持边界时，内置 `fetch` 不读取 `HTTP(S)_PROXY`/`NO_PROXY` → **warn**。fetch 的代理环境变量支持自 **Node v22.21.0**（[nodejs/node#57165](https://github.com/nodejs/node/pull/57165) 的 v22 'Jod' LTS 回移，2025-10-20 发布）与 **Node v24.0.0**（PR 于 2025-03-20 合并后随该版本落地）起存在；其间的 v23.x 与更早版本从未携带该能力。
- 对这些版本的修复建议：升级到 Node >= 22.21.0（或 >= 24）并设置 `NODE_USE_ENV_PROXY=1`，或为 fetch 配置显式代理 agent。
- 达到边界及以上：报告为 pass。该检查是纯版本号比较；可用 `--node-version` 覆盖。

## JSON 报告

`--json` 输出单个 JSON 文档，字段稳定且顺序确定。以下为一次真实输出的摘录（部分 `checks` 行已省略）：

```json
{
  "tool": "proxycheckup",
  "version": "0.1.0",
  "node": { "version": "v24.14.1", "fetchProxyEnv": "supported" },
  "configFiles": {
    "npmrc": { "path": "/tmp/demo-project/.npmrc", "found": true },
    "gitconfig": { "path": "/tmp/demo-project/.git/config", "found": true }
  },
  "noProxy": { "source": "none", "raw": null, "entries": [] },
  "host": null,
  "checks": [
    {
      "id": "env.missing-scheme",
      "severity": "fail",
      "message": "HTTPS_PROXY is set to \"proxy.corp.example:3128\" without a URL scheme; some tools assume http://, others reject the value outright.",
      "fix": "Use a full URL, e.g. http://proxy.corp.example:3128."
    }
  ],
  "summary": { "pass": 11, "warn": 3, "fail": 1, "exitCode": 1 }
}
```

- `checks` 覆盖每一条检查 id——至少每 id 一行，含 pass 行——但同一个 id 可能出现多行：多个变量或组合同时触发时，会各报一行（例如每个缺 scheme 的代理变量各有一行 `env.missing-scheme`）。想找问题的消费方请遍历 `findings`，不要按 id 对 `checks` 建索引；`findings` 只包含 `warn` 和 `fail` 行。行结构为 `{ id, severity, message, fix }`。
- `host` 在未给 `--host` 时为 `null`；给出后包含命中的规则和人类可读的原因。
- `noProxy.entries` 是解析后的规则表（原文、有效性、通配、主机、端口）。

## 隐私与安全

- 零依赖，仅用 Node 标准库。
- 全程不访问网络——所有检查都是静态分析。
- 只读取你指定的两个配置路径（默认 `./.npmrc` 与 `./.git/config`）；绝不触碰用户主目录。
- 从不运行 `git` 或其他子进程。
- 报告只回显与代理相关的键——npmrc 里的 authToken 等敏感值只参与解析、从不输出。

## 开发

```sh
npm test   # 运行 `node --test`，全程离线
```

测试套件完全基于合成 fixtures：env 字典、配置文件字符串，以及用 `fs.mkdtemp` 创建的临时目录。它不读取真实的用户目录，也不访问网络。

```console
$ npm test
…
ℹ tests 92
ℹ suites 0
ℹ pass 92
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 454
```

项目结构、设计约束与"如何新增一条检查"见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 路线图

- [ ] 可选扫描用户级 `~/.npmrc` / `~/.gitconfig`（当前出于设计考虑只查项目级）
- [ ] `--host` 支持一次传入多个主机名
- [ ] 严格模式：warn 级发现也可让 CI 失败（类似 ESLint 的 `--max-warnings`）
- [ ] 修复建议精确到具体文件/行
- [ ] 报告文案支持更多语言

以上都不是承诺——想法会持续记录，但不排期。想动手做其中一项？请先开一个 issue 讨论。

## 许可

[MIT](LICENSE) — Copyright © 2026 Jerry Lee (ecoreal).
