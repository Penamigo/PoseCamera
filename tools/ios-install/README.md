# 把 App 装到 iPhone（免费签名）

这台开发机是 Windows，没有 Xcode，iOS 安装包由 GitHub 的 macOS 机器云端编译，
构建完成后会挂在仓库的 Release「latest-build」上。下载后用 Sideloadly 和免费 Apple ID 签名安装。

> 免费 Apple ID 签名的 App 7 天后就会打不开，要重新用 Sideloadly 装一次（不用重新构建）。

## 准备

1. **电脑上装苹果的手机驱动。**
   Windows 要和 iPhone 通信必须装「Apple Mobile Device Support」。安装 iTunes（或单独装这个驱动）
   属于系统级安装，会和「公司电脑不装系统级环境」的约定冲突，装之前先自己确认。
   装完不用打开 iTunes，Sideloadly 能连上手机就行。
2. **下载 Sideloadly。** 官网 https://sideloadly.io/ ，Windows 版是免安装的单文件 exe，
   建议放到 `D:\PoseCamera-dev\downloads\`，用完可以随开发目录整个删掉。
3. **下载未签名的安装包。** 打开 https://github.com/Penamigo/PoseCamera/releases/tag/latest-build ，
   下载 `PoseCamera.ipa`（每次推送到 main 后云端会自动更新这个文件）。

## 安装步骤

1. 数据线把 iPhone 连到电脑，手机上点「信任此电脑」。
2. 打开 Sideloadly，把 `PoseCamera.ipa` 拖进去，Apple ID 填自己的 Apple ID。
3. 开始签名安装。第一次会要求输入 Apple ID 密码；如果开了双重验证，
   需要在手机上批准后，到 https://account.apple.com 生成一个 App 专用密码（不要直接填账号密码）。
4. 装完后到手机 设置 > 通用 > VPN与设备管理 里点「开发者 App」
   下面的自己的 Apple ID，选「信任」。
5. 回到桌面打开 PoseCamera，第一次会弹出摄像头权限，点「好」。

## 7 天后

App 打不开时，重复上面的安装步骤，用同样的 IPA 和 Apple ID 重新装一次即可。

## 更新 App

推送到 GitHub 的 main 分支后，云端会自动重新编译并更新 Release 上的 `PoseCamera.ipa`，
大约十几分钟。下载新的 IPA，用 Sideloadly 重新装一遍覆盖旧版本。
