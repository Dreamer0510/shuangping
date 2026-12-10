# 双屏联动

本分支为乐视 LS2718UN 与红米 Mi monitor 增加显示器输入识别和桌面布局联动。它在 TwinDesk 已配对的 Mac 与 Windows 之间传递屏幕状态和布局请求。键鼠继续使用 TwinDesk 原版实现。

## 配置

先在 TwinDesk 的普通两机模式中完成配对。每端在该应用的数据目录创建 `display-switch.json`，然后重启该端。仅将 `peerId` 设置为预期的已配对电脑 ID。开发构建可以使用独立的资料目录进行验收。

**Windows**

```powershell
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /target:exe /out:display-switch\WindowsDisplayWorker.exe display-switch\WindowsDisplayWorker.cs
```

```json
{
  "enabled": true,
  "peerId": "MAC_DEVICE_ID",
  "worker": "C:\\absolute\\path\\WindowsDisplayWorker.exe"
}
```

**Mac**

```sh
xcrun swiftc display-switch/MacDisplayWorker.swift -o display-switch/MacDisplayWorker
```

```json
{
  "enabled": true,
  "peerId": "WINDOWS_DEVICE_ID",
  "worker": "/absolute/path/MacDisplayWorker",
  "ddc": "/absolute/path/m1ddc",
  "redmiUUID": "243D0925-0E95-4036-BC24-822DB7B615EF"
}
```

Mac 端的 DDC 工具须支持 `m1ddc display <UUID> get input`，并校验屏幕应答。取得 `16` 时确认红米正显示 Mac。乐视的 TYPE C 归属通过 USB Hub 确认。Windows 只有读到红米输入 `15` 才确认红米正显示 Windows。

## 验收

先退出独立的旧双屏联动程序，避免两个程序同时改变同一块屏的布局。请使用原版 TwinDesk 已使用的键鼠配对，逐一验证分屏、双 Mac、双 Windows、再回到分屏，检查两边桌面布局、红米刷新率、点击、键盘和跨边返回。若停止联动，把配置里的 `enabled` 改成 `false`，再重启应用。

硬件标识为当前这套显示器。扩展位置为 Mac 乐视主屏、红米在右，Windows 保留原有扩展模式。镜像用于维持视频链路，物理切源仍由显示器实体键完成。键鼠按原版的边缘设置进行切换。


## 回归检查

在 Mac 或安装了 POSIX shell 的开发环境，从仓库根目录运行：

```sh
node display-switch/test-scenes.js
node display-switch/test-paired.js
```

第二项使用模拟的配对连接和显示助手验证布局请求。实际显示器的输入变化及键鼠点击仍可通过上面的实机步骤检查。