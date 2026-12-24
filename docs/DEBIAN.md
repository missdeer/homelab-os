# 在另一台 Debian 主机上监测网关

控制台主机运行网页、Go 服务和 SQLite。网关只需已有的 SSH 访问权限、Python 3 和 iproute2。采集程序经标准输入传给 `python3 -B -u -`，SSH 断开后退出。无需在网关安装服务、增加权限或更改网络配置。

## 数据来源

- 网关每两秒提供物理口计数、链路、系统负载、连接总数、IPv4 邻居和 dnsmasq 租约。主路由表的默认出口为 WAN1，其他表的默认出口为 WAN2，LAN 由 `gatewayIp` 定位。适用于网口直接配置 IPv4 的环境。网速图和近 24 小时流量只统计 WAN1，累计量来自已采集的五分钟桶。SSH 中断后重新建立速率基线。
- 设备在线状态取决于邻居可达性或无线控制器报告的关联状态。租约本身不能证明设备在线。未采集逐连接明细、设备流量和代理策略。远程模式不开放网关配置、重拨、重启、设备限制、风扇控制、文件管理和救援服务。
- 网关 SSH 用户的 `~/macip.txt` 可选，最大 64 KiB。服务首次连接时读取，之后按网关本地日期每天读取一次。同日 SSH 重连沿用内存缓存，服务重启后重新读取。文件缺失时仍使用 DHCP 租约和邻居表。
- 每行按 `02:00:00:00:00:ab - 192.0.2.11 - Work PC` 填写。已发现的设备按 MAC 匹配，手动别名优先于备注，原始 DHCP 主机名保留。实际 IP 与绑定一致才标为固定地址。同一 MAC 的记录冲突时不使用该备注。文件不会被复制到仓库或写回网关。
- 网络探测和测速从控制台主机发起。Docker、Tailscale 和数据卷来自控制台主机。具备 Docker socket 权限的账号可以通过控制台操作本机容器。只向可信管理员提供登录权限。

## 自动识别设备

没有 `macip.txt` 备注时，控制台按 MAC 补充设备名称与型号。手动别名优先，其次为绑定备注、控制器确认的 AP 名称、广播名称和 DHCP 主机名。手工维护的型号优先。设备详情显示名称来源。广播信息不改变在线状态、固定 IP、摄像头访问或管控权限。

控制台通过通往网关的网卡每两分钟用 Avahi 浏览一次 mDNS 服务，并监听 SSDP 通告。mDNS 需要控制台安装 `avahi-utils` 且 Avahi 服务运行。仅在网关邻居表确认局域网 IPv4 与 MAC 唯一对应时接受结果。SSDP 只向发送通告的私网设备读取同地址 HTTP XML 描述，校验设备标识，不跟随重定向。未收到广播、组播被隔离或无法确认归属时保留原有名称。

未发布服务的设备也可能回应 mDNS 主机名查询。控制台每轮最多查询 16 个未绑定地址，反查得到的 `.local` 主机名必须正向解析回原 IPv4，且查询前后 MAC 一致。邻居状态为 `STALE` 时还需有效 DHCP 租约与 IP、MAC 同时匹配。此规则仅用于主机名查询，不改变设备在线状态。

识别结果单独保存在控制台的 `data/client-discovery.json`，24 小时未重新确认即失效。同一设备的服务名称或型号冲突时跳过 mDNS 识别。缓存保留 mDNS 地址与主机名，避免 IP 换设备后复用旧记录。该文件含本地设备信息，不要提交或公开。不会写回网关或覆盖别名文件。

## 启动

在 Linux amd64 构建机执行 `pnpm install --frozen-lockfile`、`pnpm test`、`pnpm build`，在 `agent` 目录执行 `go vet ./...` 和 `go build -trimpath -o homelab-agent .`。把二进制和 `dist` 目录放入控制台主机的 `~/.local/share/homelab-os/`。用普通用户运行，首次安装使用独立空目录。

在控制台主机核对网关主机指纹和免交互登录。以下使用文档示例地址，请替换为实际值。SSH 别名必须在控制台主机上可用。

```sh
cd ~/.local/share/homelab-os
umask 077
mkdir -p data
ssh -oBatchMode=yes -oStrictHostKeyChecking=yes monitor@192.0.2.1 hostname
printf '%s\n' 'GATEWAY_SSH=monitor@192.0.2.1' > gateway.env
printf '%s\n' '{"gatewayIp":"192.0.2.1","lanSubnet":"192.0.2.0/24"}' > data/site.json
read -rs -p 'Console password: ' password
printf '%s' "$password" | ./homelab-agent --init-auth -out data/auth.json
unset password
./homelab-agent -data "$PWD/data" -static "$PWD/dist" -gateway-ssh monitor@192.0.2.1
```

如需查看本机数据卷容量，可按 [site.json 文档](../agent/SITE_CONFIG.md) 设置 `storageMounts` 的挂载目录、标签、文件系统和块设备。保持 `routerDataDir` 和 `driveRoots` 为空。不要复用 OpenWrt 数据目录。

## 可选的 TL-AC100 v3 无线控制器

将 [configure-ac100.py](../deploy/configure-ac100.py) 放在控制台主机的应用目录，登录该主机运行以下命令。将示例 IP 换成控制器的内网地址。

```sh
cd ~/.local/share/homelab-os
python3 configure-ac100.py 192.0.2.253
```

优先使用能查看 AP 和客户端状态的专用账号。凭据以明文保存在仅当前账号可读的 `data/ac100.json`，不要提交到仓库。管理接口使用 HTTP，登录按厂商页面格式处理密码，传输没有 TLS 保护。请只在可信内网使用。移走凭据文件可停用，下一次轮询生效。

服务直接登录控制器，只读 AP 和无线终端状态。有人查看时约每 10 秒更新，无人查看时约每 30 秒更新。终端按 MAC 关联，AP 名称重复时不猜归属。控制器返回的信道、人数、SSID、信号和在线时长可在「射频与信道」查看。连接异常时清除过期数据，保留网关采集。

控制器报告会话冲突时，服务等待一分钟再试，不强制接管会话。登录被拒绝时停止尝试，更正账号或密码后自动重试。故障详情可查看用户服务日志。

## 可选的摄像头实时画面

控制台主机需安装 FFmpeg，启用控制台登录，并在网关的 `macip.txt` 中绑定摄像头 MAC 和 IPv4。在控制台主机创建仅服务账号可读写的 `data/cameras.txt`（权限 `600`），每行一个完整的内网 RTSP 地址，例如 `rtsp://viewer:password@192.0.2.11:554/stream2`。账号和密码中的特殊字符按 URL 编码。优先使用只读账号和子码流。文件包含明文凭据，请勿提交。

在「网络终端」展开「实时画面」可同时预览，进入设备详情可单独查看。FFmpeg 只将视频转封装为分片 MP4，由浏览器解码。若浏览器报告无法解码 TP-LINK 的 `/stream1`，播放器会尝试同机的 `/stream2`。收起或切到后台即停止，最多同时打开四路，不录音录像。替换或移除配置后无需重启服务。

## 用户服务

停止前台实例后，将 [homelab-agent.service](../deploy/homelab-agent.service) 复制到控制台主机的 `~/.config/systemd/user/`，然后运行

```sh
systemctl --user daemon-reload
systemctl --user enable --now homelab-agent
loginctl enable-linger "$USER"
systemctl --user status homelab-agent
curl -fsS http://127.0.0.1:4180/api/v1/health
```

服务默认只监听回环地址。在使用浏览器的电脑运行 `ssh -N -L 127.0.0.1:4180:127.0.0.1:4180 htpc`，打开 <http://127.0.0.1:4180>。健康接口只检查服务，登录后检查网关型号、网口和连续两次采样。日志用 `journalctl --user -u homelab-agent` 查看。

更新前停止用户服务并备份整个应用目录，保留 `data` 和 `gateway.env`，验证备份后替换程序和网页。恢复时先停止服务，再还原备份。停用用 `systemctl --user disable --now homelab-agent`。用户级 linger 也可能被其他服务使用，停用前请核对。
