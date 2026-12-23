# TODOGraph CLI - AI Agent 使用指南

`dist/todograph.exe` 是一个独立的 Win64 控制台程序（Node.js SEA 打包），**目标机器无需安装 Node.js**。
它和桌面端共享同一份 `workspace.json`：桌面端运行时持有带心跳的 `<dataDir>/workspace.lock`，并通过本地命名管道实时执行、同步 UI；桌面端未运行时 CLI 使用加锁的离线模式。

## 1. 自动发现数据目录

CLI 按以下规则定位数据目录，与桌面端设置保持一致：

1. `--data-dir <path>` 显式指定（最高优先级，不会使用其他目录的实时通道）。
2. 否则读取配置根目录下的 `app-config.json`（`dataDir` 字段，桌面端“存储与定时备份”里配置的自定义目录）。
3. 否则使用配置根目录本身。

配置根目录默认为 `%APPDATA%\TODOGraph`（macOS 为 `~/Library/Application Support/TODOGraph`，Linux 为 `~/.config/TODOGraph`），
并可用环境变量 `TODOGRAPH_USER_DATA_DIR` 覆盖（与桌面端一致）。

桌面端运行时会在配置根目录写入 `runtime.json`（PID、命名管道路径、一次性会话令牌、当前 `dataDir`）。
CLI 只在 `runtime.json` 中记录的 `dataDir` 与本次目标数据目录一致、且 PID 存活时才使用实时通道：
- 没有 `runtime.json`、PID 已退出、数据目录不一致或陈旧描述符会被自动清理，随后进入离线模式（只读命令直接读取原子写入的文件；写入命令需获取 `<dataDir>/workspace.lock`，被占用时等待超时返回 `LOCK_TIMEOUT`，退出码 5）。
- 若 `runtime.json` 指向存活进程且数据目录一致，但命名管道不可达，CLI 返回 `CONTROL_UNAVAILABLE`（退出码 1）并**拒绝离线回退**，避免与仍在运行的桌面端并发写入；请稍后重试或重启桌面端。
- 请求已经发出后，若响应超时或出现协议错误，CLI 返回 `OUTCOME_UNKNOWN`（退出码 1）：写入可能已经提交，请先执行 `status --json` 读取当前 revision/状态，不要盲目重试。

写入前快照保存在 `<dataDir>/snapshots/`（默认保留最近 30 份）。

## 2. JSON 输出信封

所有命令加 `--json` 都会在 stdout 输出**单个**可解析 JSON 对象，退出码表示结果。

成功（读取）：

```json
{
  "ok": true,
  "mode": "offline",
  "revision": "7b8ff087a749c8c2",
  "data": {}
}
```

成功（写入）：额外带 `snapshotId`（写入前快照；`--dry-run` 时不落盘也不产生快照，并带 `"dryRun": true`）：

```json
{
  "ok": true,
  "mode": "live",
  "revision": "0a1b2c3d4e5f6071",
  "snapshotId": "snap-20261223-150000-123-abcd",
  "data": {}
}
```

失败：stdout 同样是单个 JSON 对象，字段为 `error.code`、`error.message`，可能附带 `error.candidates`（歧义候选列表）或 `error.preview`（删除预览）：

```json
{
  "ok": false,
  "mode": "offline",
  "revision": "7b8ff087a749c8c2",
  "error": {
    "code": "REVISION_CONFLICT",
    "message": "Workspace revision mismatch: ...",
    "preview": { "expectedRevision": "...", "currentRevision": "..." }
  }
}
```

`mode` 为 `live`（桌面端实时通道）或 `offline`（文件锁离线模式）。
`status`/`info` 的 `data` 还会包含 `configRoot`、`dataDir`、`dataDirSource`、`runtimeFile`、`mode` 以及看板/任务/灵感计数。

## 3. 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 成功 |
| `1` | 未预期错误 / IO / 校验失败 / `CONTROL_UNAVAILABLE` / `OUTCOME_UNKNOWN` |
| `2` | 参数无效，或名称匹配到多个目标（`AMBIGUOUS_TARGET`） |
| `3` | 目标或快照不存在 |
| `4` | 安全护栏拦截（删除缺少 `--confirm`、删除最后一个活跃看板等） |
| `5` | 并发冲突（`--if-rev` 不匹配、工作区锁超时） |

## 4. 目标引用与安全护栏

- `<boardRef>` / `<taskRef>` / `<subRef>` / `<ideaRef>` 解析顺序：精确 ID → 精确名称/标题（去掉首尾空白）→ 唯一的大小写不敏感名称。**多个匹配时绝不猜测**，返回退出码 2 和全部候选（含 `id`、标题）；请改用 ID。
- 所有 `delete` 命令默认只返回预览并以退出码 4 结束，不修改数据；必须显式加 `--confirm` 才会执行。即使加了 `--confirm`，也不能删除最后一个活跃看板（退出码 4）。
- `undo` 在最近一次 CLI 写入之后如果检测到又有已保存的改动（例如 GUI 编辑、导入或主题变更），会返回 `CONFIRM_REQUIRED`（退出码 4）与预览，必须加 `--confirm` 才会继续，以免静默覆盖较新的已保存修改；`--dry-run` 同样会先要求确认。`snapshot restore <id>` 是显式指定恢复目标，不需要该确认。
- `--if-rev <revision>`：写入前校验当前 revision，不匹配则以退出码 5 拒绝；重新 `status --json` 读取最新状态后重试。建议 AI Agent 每次写入都带 `--if-rev`。
- `--dry-run`：计算写入结果但不落盘、不产生快照。
- 每次真实写入前自动捕获快照（记录 `baseRevision` 与本次写入产生的 `resultRevision`）；`undo` 恢复最近一个尚未被撤销、且与当前状态不同的非 `undo` 快照，并在恢复前为当前状态再记录一份安全快照（快照记录的 `op` 为 `undo` 或 `restore`）。已通过 `undo` 恢复过的快照不会再次成为 undo 目标，因此连续 undo 会持续向前回退（即使中间有 GUI 编辑；此时会先要求 `--confirm`）。可用 `snapshot restore <id>` 按快照 ID 恢复。
- 复制（`task copy` / `board copy`）会重新生成全局唯一 ID、默认把所有 `completed` 重置为 `false`；加 `--keep-status` 保留完成状态，并对追加到已有看板的任务自动做不重叠布局。
- 当复制到同一看板导致同名任务出现时，按名称引用会返回 `AMBIGUOUS_TARGET`（退出码 2）及候选列表；请改用任务 ID（例如 `task copy` 返回的 `copiedMajorTaskIds`）。
- CLI **不提供**整份 `workspace.json` 覆盖写入命令。

## 5. 完整示例（自动验证）

以下 PowerShell 示例使用**全新的临时数据目录**，可直接复制执行。示例中的每条 CLI 命令都在发布前用临时 `--data-dir` 实测通过；注释标出预期的非零退出码。

```powershell
$exe = ".\dist\todograph.exe"
$demoData = Join-Path $env:TEMP ("todograph-demo-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory $demoData | Out-Null

# 1) 状态与基础 CRUD（均退出码 0）
& $exe status --json --data-dir $demoData
& $exe board create "CLI 示例看板" --json --data-dir $demoData
& $exe task add "准备周会" --board "CLI 示例看板" --json --data-dir $demoData
& $exe sub add "准备周会" "收集议题" --board "CLI 示例看板" --json --data-dir $demoData
& $exe sub toggle "准备周会" "收集议题" --board "CLI 示例看板" --json --data-dir $demoData
& $exe task show "准备周会" --board "CLI 示例看板" --json --data-dir $demoData

# 2) 复制任务分支与合并看板（默认重置完成状态，重新生成 ID；均退出码 0）
& $exe task copy "准备周会" --new-board "周会副本" --board "CLI 示例看板" --json --data-dir $demoData
& $exe board copy "CLI 示例看板" --to-board "周会副本" --keep-status --json --data-dir $demoData
& $exe task list --board "周会副本" --json --data-dir $demoData

# 3) 灵感池与自动布局（均退出码 0）
& $exe idea add "自动生成周报草稿" --json --data-dir $demoData
& $exe idea list --json --data-dir $demoData
& $exe layout auto --board "CLI 示例看板" --json --data-dir $demoData

# 4) 删除护栏：无 --confirm 只返回预览（退出码 4），数据不变
& $exe task delete "准备周会" --board "CLI 示例看板" --json --data-dir $demoData

# 5) 确认删除（退出码 0，返回 snapshotId）
& $exe task delete "准备周会" --board "CLI 示例看板" --confirm --json --data-dir $demoData

# 6) 快照列表、回滚（退出码 0）并确认任务已恢复（退出码 0）
& $exe snapshot list --json --data-dir $demoData
& $exe undo --json --data-dir $demoData
& $exe task show "准备周会" --board "CLI 示例看板" --json --data-dir $demoData

# 7) 乐观并发：第一次写成功（退出码 0），复用旧 revision 的第二次写被拒绝（退出码 5）
$rev = ((& $exe status --json --data-dir $demoData) | ConvertFrom-Json).revision
& $exe task add "校验并发" --board "CLI 示例看板" --if-rev $rev --json --data-dir $demoData
& $exe task add "过期写入" --board "CLI 示例看板" --if-rev $rev --json --data-dir $demoData

# 8) dry-run 只预览（退出码 0，带 dryRun）；随后查询不存在的任务返回退出码 3
& $exe task add "仅预览" --board "CLI 示例看板" --dry-run --json --data-dir $demoData
& $exe task show "仅预览" --board "CLI 示例看板" --json --data-dir $demoData

# 9) 按快照 ID 恢复：先取最新快照 ID，再恢复（退出码 0）
$snap = ((& $exe snapshot list --json --data-dir $demoData) | ConvertFrom-Json).data.snapshots[0].id
& $exe snapshot restore $snap --json --data-dir $demoData
```

真实使用时去掉 `--data-dir $demoData`，CLI 会自动发现桌面端配置的数据目录；桌面端运行时自动走实时通道。
Windows 下若用 cmd 而非 PowerShell，把 `& $exe` 换成 `todograph.exe` 并直接写数据目录路径即可。

## 6. 常用命令速查

| 命令 | 说明 |
| --- | --- |
| `status` / `info` | 连接模式、revision、计数与数据目录信息 |
| `board list` / `board show [ref]` | 看板列表 / 单个看板详情 |
| `board create <name>` / `board rename <ref> <name>` | 新建（并激活）/ 重命名 |
| `board switch <ref>` / `board archive <ref>` / `board unarchive <ref> [--switch]` | 切换 / 归档 / 取消归档 |
| `board copy [ref]`（`--to-board <ref>` 或 `--new-board <name>`） | 合并复制或复制为新看板 |
| `board delete <ref> --confirm` | 删除（保护最后一个活跃看板） |
| `task list` / `task show <ref>` / `task add <title>` | 列任务 / 详情 / 新增（自动布局） |
| `task update <ref> [--title T] [--completed bool] [--collapsed bool]` | 修改标题/完成/折叠 |
| `task toggle <ref>` / `task collapse <ref>` | 切换完成（仅独立大任务）/ 切换折叠 |
| `task reorder <ref>`（`--before <ref>` 或 `--after <ref>`） | 重排并自动布局 |
| `task copy <ref>...`（`--to-board <ref>` 或 `--new-board <name>`）`[--keep-status]` | 复制分支 |
| `task delete <ref> --confirm` | 删除大任务及全部子任务 |
| `sub add <taskRef> <title...>` | 新增子任务 |
| `sub update <taskRef> <subRef> [--title <title>] [--completed <true\|false>]` | 修改子任务标题或完成状态 |
| `sub toggle <taskRef> <subRef>` | 切换子任务完成状态 |
| `sub reorder <taskRef> <subRef>`（`--before <subRef>` 或 `--after <subRef>`） | 子任务重排 |
| `sub delete <taskRef> <subRef> --confirm` | 删除子任务 |
| `idea list` / `add <content...>` / `update <ref> <content...>` / `promote <ref>` / `delete <ref> --confirm` | 灵感池管理 |
| `layout auto [--board <ref>]` | 自动整理布局 |
| `snapshot list` / `snapshot restore <id>` | 快照列表 / 按 ID 恢复 |
| `undo` | 回滚最近一次可撤销的 CLI 写入（若之后又有已保存改动，需追加 `--confirm`） |

通用全局参数：`--json`、`--data-dir <path>`、`--if-rev <rev>`、`--dry-run`、`--confirm`、`--keep-status`、`--help`。
上下文看板用 `--board <ref>`（默认当前活跃看板）；任务/子任务用 `--board` 限定，`board` 类命令直接传位置参数。