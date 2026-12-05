# Capstan 项目审阅

Nov 11, 2026 · @Chr0nix

## 结论

Capstan 的架构与安全硬性规则在代码里都能对上，当前分支在 macOS 上检查全绿。主要问题不在正确性，而在日常使用缺口、macOS 没有 CI 覆盖，以及三个巨型文件。

本次只审阅，没有改动任何文件。

## 范围与规模

审阅对象是 `feat/macos-and-design-review` 分支，比 `main` 多一个提交（94 个文件，+3924/−660）。

| 部分 | 规模 |
| --- | --- |
| 自有 Rust（5 个 crate 加 `src-tauri`，含测试） | 约 6.8 万行，145 个文件 |
| 带补丁的第三方依赖（`vendor/`） | 约 5.4 万行 |
| 前端 TypeScript | 约 1.9 万行，其中测试约 7500 行 |
| 样式 | `ui/src/styles.css` 1818 行 |
| 提交历史 | 11 个提交 |

逐段读过的路径：终端流控、SSH 信任与连接建立、连接池、Vault 封装与写入、macOS 本地文件层、Tauri 命令注册和前端终端会话。传输引擎、远程编辑、端口转发、Shell 集成和 `vendor/` 补丁只看了结构和测试结果，没有逐行审。

## 检查结果

在 macOS 上能跑的交付前检查全部通过。

| 检查 | 结果 |
| --- | --- |
| `cargo fmt --all -- --check` | 通过 |
| `cargo clippy --workspace --all-targets -- -D warnings` | 通过 |
| 同上，加 `--features tauri-runtime` | 通过 |
| `cargo test --workspace` 与 `cargo test -p capstan-app --features tauri-runtime` | 两轮合计 492 个用例全部通过 |
| `pnpm -C ui typecheck` | 通过 |
| `pnpm -C ui test` | 561 个全部通过，需加 `NODE_OPTIONS=--no-webstorage` |

本机 Node 是 26，不加该参数时 `App.test.tsx` 会挂 1 个用例（Node 25 起内置的 `localStorage` 全局覆盖了 jsdom 的）。README 已注明，CI 用 Node 22 不受影响。

没有跑的检查：

- Windows 专属测试：ConPTY、WSL、`vendor/capstan-native-windows`。
- 浏览器测试：`test:layout`、`test:sftp-layout`、`test:security`。
- `cargo test --workspace --all-features`。
- `cargo deny check all`，本机未安装 cargo-deny。
- 真实 OpenSSH 兼容测试，未设置 `CAPSTAN_TEST_SSHD`。

## 已核实落实的规则

`AGENTS.md` 里能在 macOS 上核实的硬性规则都已落实；捆绑 ConPTY 的加载与回退是 Windows 专属，本次没有验证。

| 规则 | 核实结果 | 依据 |
| --- | --- | --- |
| `crates/*` 不依赖 Tauri | 五个 crate 的依赖树里都没有 tauri | `cargo tree` |
| 终端字节流走原始二进制 Channel | 帧用 `InvokeResponseBody::Raw` 发送，小帧补零到 1024 字节以避开 Tauri 的内联 JSON 路径 | `src-tauri/src/lib.rs:510` |
| 按字节 ACK 的背压 | ACK 在 `xterm.write` 回调里发出；预算覆盖排队与在途字节，超过 1 MiB 暂停、低于 256 KiB 恢复 | `crates/capstan-terminal/src/output.rs`、`ui/src/terminal/session.ts:427` |
| 兼容配置复用一条 SSH 连接 | 复用键含地址、端口、用户、凭据及版本、指纹、Agent 身份与转发、代理路径 | `crates/capstan-ssh/src/pool.rs:18` |
| 同一连接最多 3 个 SFTP 子系统 | 上限为 3，都是已认证连接上的通道；没有另建 TCP 或解析 `sftp` 命令输出 | `crates/capstan-ssh/src/sftp_pool.rs:11` |
| 只有可见窗格挂载 WebGL | 可见时挂载，隐藏或上下文丢失时释放 | `ui/src/terminal/session.ts:407` |
| 主机指纹变化必须阻断 | 变化直接返回错误；用户确认前后各查一次，过期的确认不会落盘 | `crates/capstan-ssh/src/lib.rs:342` |
| 前端不接触明文凭据 | 主密码走原生对话框，不进 WebView；命令只接收主机或凭据 ID | `src-tauri/src/native_dialog.rs` |
| 前端不能提交任意本地路径 | 读写文件的命令不接收本地路径，路径只来自原生选择器和拖放 token；唯一的路径参数是本地终端的起始目录 | `src-tauri/src/*_commands.rs` |
| 不启用 shell、fs 插件 | 只用 snap-layout、global-shortcut、updater；`deny.toml` 明确禁用这两个插件 | `src-tauri/Cargo.toml`、`deny.toml` |
| Vault 加密与原子写入 | Argon2id 参数有上限校验；KEK 包裹 DEK 时把头部和密文哈希绑进认证数据；写入先落临时文件再替换 | `crates/capstan-vault/src/envelope.rs`、`store.rs:732` |
| 库代码不用 `unwrap()` / `expect()` | 非测试代码里没有找到 | 关键字扫描 |

## 影响日常使用的问题

五项都不破坏数据，但会在日常使用中碰到。前三项是确定的缺口，第四项是推测，第五项需要确认是否有意为之。

| # | 问题 | 位置 | 建议 |
| --- | --- | --- | --- |
| 1 | DNS 解析只取第一个地址。双栈主机的 IPv6 不通时会直接超时失败，不回退到 IPv4 | `crates/capstan-ssh/src/lib.rs:1142` | 在 15 秒握手预算内依次尝试全部地址，补一个首地址不可达的测试 |
| 2 | 终端不可配置。字体写死，字号和回滚行数没有设置，xterm 默认只留 1000 行回滚 | `ui/src/terminal/session.ts:199` | 先把回滚调大，再把字体、字号、回滚加进 `settings.json`（PLAN §2.5 已列了字体） |
| 3 | 纯文本 URL 不可点击。只配置了 OSC 8 的 `linkHandler`，没有 web-links 插件或自定义 link provider | `ui/src/terminal/session.ts:209` | 加 link provider，复用现有的非 http(s) 确认流程；与 PLAN §4.7 对齐 |
| 4 | 高 RTT 下传输时输入卡顿 2–3.5 秒（看板待办第 1 项，原因未定位） | `crates/capstan-ssh/src/sftp/client.rs:21` | 见下方推测，先用一次对比测量验证 |
| 5 | 文件夹上传里只要有一个符号链接或特殊文件，整批直接失败 | `crates/capstan-core/src/native_fs/unix.rs:767` | 确认是否符合预期；若不是，改为跳过并在队列里提示 |

**关于第 4 项的推测（未实测）。** Shell 和 SFTP 共用一条 TCP 连接，按键会排在已入队的文件数据后面。SFTP 最多 208 个在途请求，每个 32 KiB，合计约 6.5 MiB。在 2–3 MiB/s 的链路上，排空这些数据正好需要 2–3 秒，与记录的停顿时长吻合。

验证方法：临时把在途上限调到四分之一，用现有的混合负载脚本重测一次。停顿若按比例缩短，就可以考虑在同一连接有交互 Shell 时降低流水线深度。

## 工程风险

最该先补的是 macOS 的 CI：新增的安全敏感代码目前只靠本机测试守着。

| # | 问题 | 位置 | 建议 |
| --- | --- | --- | --- |
| 6 | macOS 没有 CI。Unix 本地文件层有 1071 行安全敏感代码，Ubuntu job 只跑 OpenSSH 兼容套件 | `.github/workflows/windows.yml`、`crates/capstan-core/src/native_fs/unix.rs` | 合并前加一个 macOS job，跑 clippy 和 `cargo test --workspace` |
| 7 | 三个巨型文件：4296 行、2753 行，以及一个 2010 行、49 个 `useState` 的单组件 | `crates/capstan-core/src/lib.rs`、`src-tauri/src/lib.rs`、`ui/src/App.tsx` | 改到时顺手拆，不必专门重构；`App.tsx` 可先拆出主机编辑器和 Vault 设置 |
| 8 | 粘合层承担了业务编排。关窗流程和自动锁定写在 `register_commands` 的闭包里，超出“只做参数转换和转发” | `src-tauri/src/lib.rs:2337` | 沿用已有的 `capstan_core::application`，把退出编排整体移过去 |
| 9 | Windows 图标是占位符。构建脚本生成 1×1 的 ICO，`icons/` 里只有 PNG 和 ICNS | `src-tauri/build.rs`、`src-tauri/tauri.conf.json` | 补 `icon.ico` 并在 bundle 配置里引用；本次未在 Windows 上确认实际显示 |
| 10 | 完全没有诊断日志。全仓库只有几处 `eprintln!`，重连和卡顿类问题留不下线索 | 全局 | 加一个有界的本地事件日志，只记错误码、阶段和耗时，不记主机、路径和终端内容 |

## 卫生项

都是低风险、改动小的清理，可以合成一两个提交。

| # | 问题 | 位置 | 建议 |
| --- | --- | --- | --- |
| 11 | Vault 文件名不一致：PLAN 写 `vault.cvault`，代码用 `vault.capstan` | `docs/PLAN.md` §2.5、`src-tauri/src/lib.rs:1975` | 改 PLAN 并在决策记录补一行 |
| 12 | 技术栈描述与实际不符：文档列了 Tailwind 4、cmdk、search 和 web-links 插件，实际是手写 CSS 和自研搜索 | `AGENTS.md`、`docs/PLAN.md` §2.1、`ui/package.json` | 按实际更新文档，或确认是否还要引入 |
| 13 | 残留的 M0 描述：“M0 terminal slice”“Keep packaging disabled for M0”“M0 window” | `src-tauri/Cargo.toml:7`、`:72`、`src-tauri/capabilities/default.json:4` | 改成当前描述 |
| 14 | 部分依赖没有用 `=` 固定：`serde`、`thiserror`、`winreg`、`tempfile`、`tauri = "2"`、`tauri-build = "2"` | `crates/capstan-pty/Cargo.toml`、`src-tauri/Cargo.toml` | 按 `Cargo.lock` 里的版本固定 |
| 15 | tokio 的 `test-util` 在正式依赖里，只有测试用到 | `crates/capstan-ssh/Cargo.toml:17` | 移到 `dev-dependencies` |
| 16 | Unix 上 Vault 文件权限随 umask，创建时没有设 0600。文件已加密，`~/Library` 默认 0700，风险低 | `crates/capstan-vault/src/store.rs:750` | Unix 下创建临时文件时指定 0600 |
| 17 | 五个命令没有其他命令都有的窗口来源检查：终端的写入、调整大小、ACK、停止，以及 `answer_host_trust`。单窗口下无害 | `src-tauri/src/lib.rs:750`、`:1737` | 补上 `window.label()` 判断，保持一致 |
| 18 | Node 版本没有固定，Node 25 起跑前端测试要手动加参数 | `ui/package.json`、`ui/src/test-setup.ts` | 加 `.nvmrc` 或 `engines`，或在测试初始化里改用 jsdom 的 `localStorage` |
| 19 | 提交粒度过大：本分支一个提交混了 macOS 适配和设计评审修复 | 提交 `7f618f4` | 以后按主题分开提交，便于审阅和回退 |

## 建议的处理顺序

先修会在日常使用中碰到的，再补守护，最后清理。

1. 修 DNS 回退（第 1 项）。改动小，可用进程内 russh 服务端测试。
2. 调大回滚并加上纯文本链接（第 2、3 项）。字体和字号设置可以随后再做。
3. 加 macOS CI job（第 6 项），再合并本分支。
4. 做一次在途上限的对比测量（第 4 项），确认或排除推测。
5. 一次性清理卫生项（第 11–18 项）。
6. 巨型文件、退出编排和诊断日志（第 7、8、10 项）按需处理，不设期限。

第 5 项（符号链接）和第 9 项（Windows 图标）需要维护者先确认预期。
