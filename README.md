# 帧刻网页版

用 iPhone Safari 打开 [帧刻](https://cyuaa.github.io/framecut-web/)。选择视频、调整播放倍速、设置入点和出点，或者用中文指令生成剪辑计划。原尺寸 PNG、原帧 ZIP 和变速 MP4 都在浏览器里生成。到“导出记录”保存结果，关闭页面会释放本次会话的文件。

预览使用系统解码器。对带常规时间表的 MP4 / MOV，精确步进使用视频轨道的显示时间戳。按需启动的单线程 [FFmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) 从 npm 镜像下载固定版本的编码器并校验 SHA-256，使用浏览器缓存。首次精确剪辑约需下载 32 MB，成片最长边为 1920 像素。用完整 MP4 原速保留原声音轨导出时，直接复用源文件。

网页及演示素材通过 GitHub Pages 提供。选中的视频、帧图和导出文件只在当前设备上处理。
