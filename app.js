import { readIndex, lowerBound } from "./frame-times.js";
import { ImageArchive } from "./archive.js";

const byId = (id) => document.getElementById(id);
const player = byId("video");
const rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
for (const field of ["rate", "speed"])
  for (const rate of rates) {
    byId(field).add(new Option(`${rate}×`, rate, rate === 1, rate === 1));
  }
let sourceFile = null,
  sourceURL = null,
  sourceVersion = 0,
  samplePromise,
  indexPromise;
let activeJob = null,
  plan = null;
const records = [];
const unavailableIndex =
  "这种视频可按时间播放、剪辑和取图。精确帧号支持带时间表的 MP4 / MOV。";
const number = (value) => Number(value.toFixed(6));
function clock(time) {
  const millis = Math.max(0, Math.round((time || 0) * 1000));
  return `${String(Math.floor(millis / 60000)).padStart(2, "0")}:${String(Math.floor(millis / 1000) % 60).padStart(2, "0")}.${String(millis % 1000).padStart(3, "0")}`;
}
function notify(text, error = false) {
  byId("statusBox").hidden = !text;
  byId("statusBox").classList.toggle("error", error);
  byId("status").textContent = text;
}
function currentFile() {
  if (sourceFile) return Promise.resolve(sourceFile);
  if (!samplePromise)
    samplePromise = fetch("./assets/road.mp4")
      .then((response) => {
        if (!response.ok) throw Error("示例视频未能载入，请重新打开页面。");
        return response.blob();
      })
      .catch((error) => {
        samplePromise = null;
        throw error;
      });
  return samplePromise;
}
let timeline;
function frameIndex() {
  const index = lowerBound(timeline, player.currentTime + 0.000001) - 1;
  return Math.max(0, index);
}
function updateClock() {
  byId("clock").textContent = clock(player.currentTime);
  byId("frame").textContent = timeline?.length
    ? `第 ${frameIndex() + 1} / ${timeline.length} 帧`
    : "按时间预览";
}
function updateControls() {
  const ready = Number.isFinite(player.duration) && player.videoWidth > 0;
  for (const id of [
    "prev",
    "next",
    "still",
    "rate",
    "start",
    "end",
    "speed",
    "audio",
    "markIn",
    "markOut",
    "reset",
    "clip",
    "batch",
    "execute",
    "stride",
    "command",
  ])
    byId(id).disabled = !ready || !!activeJob;
  byId("pick").disabled = !!activeJob;
  byId("cancel").hidden = !activeJob;
  player.controls = !activeJob;
}
function clearPlan() {
  plan = null;
  byId("plan").hidden = true;
}
function markBounds() {
  byId("start").value = 0;
  byId("end").value = Number.isFinite(player.duration)
    ? number(player.duration)
    : "";
}
let sourceWidth = 0,
  sourceHeight = 0,
  captureVideo = null;
function metadata() {
  sourceWidth = player.videoWidth;
  sourceHeight = player.videoHeight;
  byId("details").textContent =
    `${player.videoWidth} × ${player.videoHeight} · ${clock(player.duration)}`;
  markBounds();
  updateControls();
  updateClock();
}
player.addEventListener("loadedmetadata", metadata);
player.addEventListener("loadeddata", updateControls);
player.addEventListener("timeupdate", updateClock);
player.addEventListener("seeked", updateClock);
player.addEventListener("error", () => {
  updateControls();
  notify("浏览器无法解码这段视频。请选可播放的 MP4 或 MOV。", true);
});
byId("pick").onchange = () => {
  const file = byId("pick").files[0];
  if (!file || activeJob) return;
  player.pause();
  sourceVersion++;
  sourceWidth = sourceHeight = 0;
  timeline = null;
  indexPromise = null;
  sourceFile = file;
  const oldURL = sourceURL;
  const extension = file.name.split(".").pop().toLowerCase();
  const knownTypes = {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
  };
  const playbackBlob = file.slice(
    0,
    file.size,
    knownTypes[extension] || file.type,
  );
  sourceURL = URL.createObjectURL(playbackBlob);
  player.removeAttribute("poster");
  player.src = sourceURL;
  player.load();
  if (oldURL) URL.revokeObjectURL(oldURL);
  byId("source").textContent = file.name;
  byId("details").textContent = "读取素材中…";
  byId("rate").value = "1";
  player.playbackRate = 1;
  byId("pick").value = "";
  clearPlan();
  notify("");
  updateControls();
  updateClock();
};
byId("rate").onchange = () => {
  player.playbackRate = Number(byId("rate").value);
};
player.addEventListener("ratechange", () => {
  if (rates.includes(player.playbackRate))
    byId("rate").value = String(player.playbackRate);
});
byId("reset").onclick = () => {
  markBounds();
  clearPlan();
};
byId("markIn").onclick = () => {
  byId("start").value = number(
    timeline?.length ? timeline[frameIndex()] : player.currentTime,
  );
  clearPlan();
};
byId("markOut").onclick = () => {
  byId("end").value = number(
    timeline?.length
      ? (timeline[frameIndex() + 1] ?? player.duration)
      : player.currentTime,
  );
  clearPlan();
};
for (const id of ["start", "end", "speed", "stride", "audio", "command"])
  byId(id).addEventListener("input", clearPlan);
function selection() {
  const start = byId("start").valueAsNumber,
    end = byId("end").valueAsNumber;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    !(start < end) ||
    end > player.duration + 0.000001
  )
    throw Error(
      `请输入 0 至 ${number(player.duration)} 秒之间的有效入点和出点。`,
    );
  return {
    start,
    end: Math.min(end, player.duration),
    speed: Number(byId("speed").value),
    audio: byId("audio").checked,
  };
}
async function ensureIndex() {
  if (timeline !== undefined && timeline !== null) return timeline;
  if (!indexPromise) {
    const version = sourceVersion,
      duration = player.duration;
    indexPromise = currentFile()
      .then((file) => readIndex(file, duration))
      .catch(() => null)
      .then((times) => {
        if (version !== sourceVersion) throw Error("素材已经更换。");
        timeline = times;
        updateClock();
        return timeline;
      });
  }
  return indexPromise;
}
function checkJob(signal) {
  if (signal.aborted) throw new DOMException("已取消", "AbortError");
}
function eventOrAbort(type, signal, action, media = player) {
  return new Promise((resolve, reject) => {
    checkJob(signal);
    const finish = (error) => {
      clearTimeout(timer);
      media.removeEventListener(type, done);
      media.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
      if (error) reject(error);
      else resolve();
    };
    const done = () => finish(),
      failed = () => finish(Error("当前画面未能解码。")),
      aborted = () => finish(new DOMException("已取消", "AbortError"));
    const timer = setTimeout(
      () => finish(Error("读取画面超时，请先播放一下视频再重试。")),
      15000,
    );
    media.addEventListener(type, done);
    media.addEventListener("error", failed);
    signal.addEventListener("abort", aborted);
    try {
      action?.();
    } catch (error) {
      finish(error);
    }
  });
}
async function seek(time, signal, media = player) {
  checkJob(signal);
  media.pause();
  const target = Math.min(
    Math.max(0, time),
    Math.max(0, media.duration - 0.000001),
  );
  if (media.seeking || Math.abs(media.currentTime - target) > 0.000002)
    await eventOrAbort(
      "seeked",
      signal,
      () => {
        media.currentTime = target;
      },
      media,
    );
  if (media.readyState < 2) {
    await eventOrAbort(
      "loadeddata",
      signal,
      () => {
        media.preload = "auto";
      },
      media,
    );
  }
  if (media === player) updateClock();
}
async function seekFrame(index, signal, media = player) {
  const times = await ensureIndex();
  checkJob(signal);
  if (!times?.length) throw Error(unavailableIndex);
  if (!Number.isSafeInteger(index) || index < 0 || index >= times.length)
    throw Error(`帧号范围为 1 至 ${times.length}。`);
  const stop = times[index + 1] ?? player.duration;
  await seek((times[index] + stop) / 2, signal, media);
}
// Some mobile WebKit decoders adapt the video bitmap to the visible player size.
// Use a source-sized video for snapshots when that happens. One decoder serves a whole batch.
async function getCaptureVideo(signal) {
  if (captureVideo) return captureVideo;
  if (player.videoWidth === sourceWidth && player.videoHeight === sourceHeight)
    return player;
  const media = document.createElement("video");
  captureVideo = media;
  media.className = "frame-decoder";
  media.width = sourceWidth;
  media.height = sourceHeight;
  media.setAttribute("aria-hidden", "true");
  media.preload = "auto";
  media.playsInline = true;
  media.muted = true;
  document.body.append(media);
  await eventOrAbort(
    "loadeddata",
    signal,
    () => {
      media.src = player.currentSrc;
      media.load();
    },
    media,
  );
  return media;
}
function releaseCaptureVideo() {
  if (!captureVideo) return;
  captureVideo.removeAttribute("src");
  captureVideo.load();
  captureVideo.remove();
  captureVideo = null;
}
function pixels(media) {
  if (!media.videoWidth || !media.videoHeight || media.readyState < 2)
    throw Error("请先播放视频或选择一个可解码的画面。");
  const canvas = document.createElement("canvas");
  canvas.width = media.videoWidth;
  canvas.height = media.videoHeight;
  return new Promise((resolve, reject) => {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw Error("手机可用内存不足以保存这张全尺寸图。");
    ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      canvas.width = canvas.height = 1;
      if (blob) resolve(blob);
      else reject(Error("这张画面超过了浏览器可用内存。"));
    }, "image/png");
  });
}
function addRecord(name, blob) {
  const url = URL.createObjectURL(blob),
    li = document.createElement("li"),
    desc = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = name;
  const time = document.createElement("time");
  time.textContent = `${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} · ${blob.size < 1048576 ? Math.ceil(blob.size / 1024) + " KB" : (blob.size / 1048576).toFixed(1) + " MB"}`;
  desc.append(title, time);
  li.append(desc);
  const file = new File([blob], name, { type: blob.type });
  const save = document.createElement("a");
  save.textContent = "下载";
  save.href = url;
  save.download = name;
  if (navigator.canShare?.({ files: [file] })) {
    const share = document.createElement("button");
    share.textContent = "保存 / 分享";
    share.onclick = async () => {
      try {
        await navigator.share({ files: [file] });
      } catch (error) {
        if (error.name !== "AbortError")
          notify("请点“下载”将文件保存到设备。", true);
      }
    };
    li.append(share);
  }
  li.append(save);
  byId("results").prepend(li);
  records.unshift({ url, li });
  if (records.length > 12) {
    const old = records.pop();
    old.li.remove();
    URL.revokeObjectURL(old.url);
  }
  byId("empty").hidden = true;
  byId("count").textContent = records.length;
  notify(`${name} 已生成，请在“导出记录”中保存。`);
}
function baseName() {
  return (sourceFile?.name.replace(/\.[^.]+$/, "") || "山路示例")
    .replace(/[\\/:*?"<>|]/g, "_")
    .slice(0, 64);
}
async function still(signal, specific) {
  player.pause();
  if (specific !== undefined) await seekFrame(specific, signal);
  else {
    const time = player.currentTime;
    await seek(time, signal);
  }
  const media = await getCaptureVideo(signal);
  if (media !== player) await seek(player.currentTime, signal, media);
  const blob = await pixels(media);
  checkJob(signal);
  const suffix = timeline?.length
    ? `第${frameIndex() + 1}帧`
    : `${number(player.currentTime)}秒`;
  addRecord(`${baseName()}-${suffix}.png`, blob);
}
async function imageBatch(signal, range, stride) {
  const times = await ensureIndex();
  checkJob(signal);
  if (!times?.length) throw Error(unavailableIndex);
  if (!Number.isSafeInteger(stride) || stride < 1)
    throw Error("取帧间隔需要是正整数。");
  const first = lowerBound(times, range.start - 1e-8),
    last = lowerBound(times, range.end - 1e-8);
  const count = Math.ceil((last - first) / stride);
  if (count < 1 || count > 120)
    throw Error(
      `这段选区会导出 ${count} 张图。请缩短选区或增加间隔，每包可保存 1 至 120 张。`,
    );
  const zip = new ImageArchive(),
    rows = ["frame,seconds,file"];
  const media = await getCaptureVideo(signal);
  let total = 0;
  for (let i = first, n = 0; i < last; i += stride) {
    notify(`正在提取 ${++n} / ${count} 张画面…`);
    await seekFrame(i, signal, media);
    const image = await pixels(media);
    checkJob(signal);
    total += image.size;
    if (total > 128 * 1024 * 1024)
      throw Error("这组图片超过 128 MB，请分成更短的选区。");
    const filename = `frame-${String(i + 1).padStart(6, "0")}.png`;
    await zip.add(filename, image);
    rows.push(`${i + 1},${times[i].toFixed(6)},${filename}`);
  }
  await zip.add("frames.csv", new Blob([rows.join("\r\n") + "\r\n"]));
  checkJob(signal);
  addRecord(`${baseName()}-${count}帧.zip`, zip.finish());
}
async function clip(signal, range) {
  const file = await currentFile();
  checkJob(signal);
  const name = `${baseName()}-${number(range.start)}到${number(range.end)}秒-${range.speed}x.mp4`;
  if (
    range.start === 0 &&
    Math.abs(range.end - player.duration) < 0.000001 &&
    range.speed === 1 &&
    range.audio &&
    (!sourceFile || (file.type === "video/mp4" && /\.mp4$/i.test(file.name)))
  ) {
    addRecord(name, file);
    return;
  }
  const output = await new Promise((resolve, reject) => {
    const worker = new Worker("./encode-worker.js");
    const finish = (error, data) => {
      worker.terminate();
      signal.removeEventListener("abort", aborted);
      if (error) reject(error);
      else resolve(data);
    };
    const aborted = () => finish(new DOMException("已取消", "AbortError"));
    signal.addEventListener("abort", aborted, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.error) finish(Error(data.error));
      else if (data.bytes) finish(null, data.bytes);
      else if (data.status) notify(data.status);
    };
    worker.onerror = () =>
      finish(Error("手机编码器未能运行。请缩短选区，确认页面在前台后重试。"));
    worker.postMessage({ file, ...range });
  });
  checkJob(signal);
  addRecord(name, new Blob([output], { type: "video/mp4" }));
}
async function run(action) {
  if (activeJob) return;
  const controller = new AbortController();
  activeJob = controller;
  player.pause();
  updateControls();
  notify("正在读取素材…");
  try {
    await action(controller.signal);
  } catch (error) {
    notify(
      error.name === "AbortError" ? "已取消。" : error.message,
      error.name !== "AbortError",
    );
  } finally {
    releaseCaptureVideo();
    activeJob = null;
    updateControls();
  }
}
byId("cancel").onclick = () => activeJob?.abort();
for (const [id, delta] of [
  ["prev", -1],
  ["next", 1],
])
  byId(id).onclick = () =>
    run(async (signal) => {
      const times = await ensureIndex();
      if (!times?.length) throw Error(unavailableIndex);
      await seekFrame(
        Math.max(0, Math.min(times.length - 1, frameIndex() + delta)),
        signal,
      );
      notify("");
    });
byId("still").onclick = () => run((signal) => still(signal));
byId("clip").onclick = () => run((signal) => clip(signal, selection()));
byId("batch").onclick = () =>
  run((signal) =>
    imageBatch(signal, selection(), byId("stride").valueAsNumber),
  );

function parseCommand(raw) {
  const text = raw.normalize("NFKC").toLowerCase().replace(/\s/g, "");
  const actions = [];
  for (const part of text.split(/(?:[，,;；]|然后|再)/).filter(Boolean)) {
    const span = part.match(
      /(?:第)?(\d+(?:\.\d+)?)秒?(?:到|至|[-~—])(\d+(?:\.\d+)?)秒?/,
    );
    const rate = part.match(/(\d+(?:\.\d+)?)(?:倍速?|x)/);
    const frame = part.match(/第(\d+)帧/);
    if (frame && /图|帧/.test(part)) {
      const index = Number(frame[1]) - 1;
      if (index < 0) throw Error("帧号从 1 开始。");
      actions.push({
        kind: "image",
        index,
        label: `保存第 ${index + 1} 帧 PNG`,
      });
      continue;
    }
    if (!/剪|截取|片段|倍速|逐帧|每.+帧/.test(part))
      throw Error(
        "可以输入“把第 2 到 8 秒剪成 2 倍速”或“导出第 72 帧的原图”。",
      );
    const range = selection();
    if (span) {
      range.start = Number(span[1]);
      range.end = Number(span[2]);
    }
    if (rate) range.speed = Number(rate[1]);
    if (
      range.start < 0 ||
      range.end > player.duration + 0.000001 ||
      range.end <= range.start ||
      !(range.speed >= 0.25 && range.speed <= 4)
    )
      throw Error("请检查选区和倍速，成片支持 0.25 至 4 倍速。");
    if (/播放/.test(part) && !/(?:剪|导出)/.test(part)) {
      actions.push({ kind: "play", range, label: `用 ${range.speed}× 播放` });
      continue;
    }
    if (/逐帧|每.+帧/.test(part)) {
      const stride = Number(part.match(/每(?:隔)?(\d+)帧/)?.[1] || 1);
      actions.push({
        kind: "batch",
        range,
        stride,
        label: `${range.start}–${range.end} 秒，每 ${stride} 帧保存一张`,
      });
      continue;
    }
    actions.push({
      kind: "clip",
      range,
      label: `导出 ${range.start}–${range.end} 秒的 ${range.speed}× MP4`,
    });
  }
  if (!actions.length) throw Error("请输入要剪辑的时间段或要提取的帧号。");
  return actions;
}
byId("commandForm").onsubmit = (event) => {
  event.preventDefault();
  if (activeJob) return;
  clearPlan();
  try {
    plan = parseCommand(byId("command").value);
    byId("planText").textContent = plan.map((a) => a.label).join("，随后");
    byId("plan").hidden = false;
    notify("");
  } catch (e) {
    notify(e.message, true);
  }
};
byId("execute").onclick = () => {
  if (!plan) return;
  const actions = plan.slice();
  run(async (signal) => {
    for (const action of actions) {
      checkJob(signal);
      if (action.kind === "image") await still(signal, action.index);
      else if (action.kind === "clip") await clip(signal, action.range);
      else if (action.kind === "batch")
        await imageBatch(signal, action.range, action.stride);
      else {
        player.playbackRate = action.range.speed;
        await player.play();
        notify("");
      }
    }
  });
};
if (player.readyState >= 1) metadata();
else updateControls();
