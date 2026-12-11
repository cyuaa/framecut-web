// Local single-threaded encoder. Only immutable encoder resources are fetched.
// The selected video is mounted as a Blob and read on demand by WORKERFS.
const baseURLs = [
  "https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd/",
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/",
];
const integrity = {
  "ffmpeg-core.js":
    "b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21",
  "ffmpeg-core.wasm":
    "9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7",
};
async function matches(bytes, want) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return (
    Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("") === want
  );
}
async function asset(name) {
  const key = new URL("./engine-cache/" + integrity[name], self.location.href)
    .href;
  const cache = await self.caches
    ?.open("framecut-web-encoder-0.12.10")
    .catch(() => null);
  const hit = await cache?.match(key).catch(() => null);
  if (hit) {
    const bytes = await hit.arrayBuffer();
    if (await matches(bytes, integrity[name])) return bytes;
  }
  for (const base of baseURLs) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await fetch(base + name, {
        signal: controller.signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (!res.ok) continue;
      const bytes = await res.arrayBuffer();
      if (!(await matches(bytes, integrity[name]))) continue;
      await cache?.put(key, new Response(bytes)).catch(() => {});
      return bytes;
    } catch {
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error("编码器下载失败。请检查网络后重试。");
}
function audioTempo(speed) {
  const filters = [];
  while (speed < 0.5) {
    filters.push("atempo=0.5");
    speed /= 0.5;
  }
  while (speed > 2) {
    filters.push("atempo=2");
    speed /= 2;
  }
  filters.push("atempo=" + speed);
  return filters.join(",");
}
self.onmessage = async ({ data }) => {
  try {
    const { file, start, end, speed, audio } = data;
    self.postMessage({ status: "正在准备本机编码器，首次约 32 MB…" });
    const [script, wasmBinary] = await Promise.all([
      asset("ffmpeg-core.js"),
      asset("ffmpeg-core.wasm"),
    ]);
    const scriptURL = URL.createObjectURL(
      new Blob([script], { type: "text/javascript" }),
    );
    try {
      importScripts(scriptURL);
    } finally {
      URL.revokeObjectURL(scriptURL);
    }
    const core = await self.createFFmpegCore({
      wasmBinary: new Uint8Array(wasmBinary),
    });
    core.FS.mkdir("/input");
    core.FS.mount(
      core.FS.filesystems.WORKERFS,
      { blobs: [{ name: "source", data: file }] },
      "/input",
    );
    const outSeconds = (end - start) / speed;
    self.postMessage({ status: "正在本机剪辑，请保持此页面打开…" });
    let last = -1;
    core.setProgress(({ time }) => {
      const percent = Math.max(
        0,
        Math.min(99, Math.round((time / 1000000 / outSeconds) * 100)),
      );
      if (percent !== last && Number.isFinite(percent)) {
        last = percent;
        self.postMessage({ status: `正在本机剪辑 · ${percent}%` });
      }
    });
    // -t before -i trims in source time, while final -t caps output time after retiming.
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-threads",
      "1",
      "-ss",
      String(start),
      "-t",
      String(end - start),
      "-i",
      "/input/source",
      "-map",
      "0:v:0",
    ];
    if (audio)
      args.push(
        "-map",
        "0:a:0?",
        "-af",
        audioTempo(speed),
        "-c:a",
        "aac",
        "-b:a",
        "128k",
      );
    else args.push("-an");
    const filters = [
      "setpts=(PTS-STARTPTS)/" + speed,
      "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      "setsar=1",
    ];
    args.push(
      "-vf",
      filters.join(","),
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-threads",
      "1",
      "-t",
      String(outSeconds),
      "-movflags",
      "+faststart",
      "-map_metadata",
      "-1",
      "/clip.mp4",
    );
    const code = core.exec(...args);
    if (code !== 0)
      throw new Error("这段视频未能完成编码，可以缩短选区或尝试 H.264 素材。");
    const output = core.FS.readFile("/clip.mp4");
    self.postMessage({ bytes: output.buffer }, [output.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message || "剪辑失败，请重试。" });
  }
};
