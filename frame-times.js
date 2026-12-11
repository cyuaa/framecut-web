// ISO BMFF timing tables. Read only the movie header, even when mdat precedes it.
const maxTableBytes = 48 * 1024 * 1024;
const maxSamples = 2000000;
const typeAt = (view, offset) =>
  String.fromCharCode(
    ...new Uint8Array(view.buffer, view.byteOffset + offset, 4),
  );
function header(view, at, remaining) {
  if (remaining < 8) throw new Error("视频索引不完整。");
  let length = view.getUint32(at),
    head = 8;
  if (length === 1) {
    length = Number(view.getBigUint64(at + 8));
    head = 16;
  }
  if (length === 0) length = remaining;
  if (!Number.isSafeInteger(length) || length < head || length > remaining)
    throw new Error("视频索引范围异常。");
  return { type: typeAt(view, at + 4), length, head };
}
function children(view, start, end) {
  const result = [];
  for (let at = start; at < end; ) {
    const { type, length, head } = header(view, at, end - at);
    result.push({ type, start: at + head, end: at + length });
    at += length;
  }
  return result;
}
function only(boxes, type) {
  return boxes.find((box) => box.type === type);
}
function scale(view, box) {
  return view.getUint32(box.start + (view.getUint8(box.start) === 1 ? 20 : 12));
}
function runs(view, box, signed) {
  const size = view.getUint32(box.start + 4);
  if (box.start + 8 + size * 8 > box.end) throw new Error("视频时间表不完整。");
  const rows = [];
  for (let i = 0, p = box.start + 8; i < size; i++, p += 8) {
    rows.push([
      view.getUint32(p),
      signed ? view.getInt32(p + 4) : view.getUint32(p + 4),
    ]);
  }
  return rows;
}
function presentationTimes(view, stbl, mediaScale) {
  const boxes = children(view, stbl.start, stbl.end);
  const timing = only(boxes, "stts"),
    offsets = only(boxes, "ctts");
  if (!timing || !mediaScale) return null;
  const decode = runs(view, timing, false);
  const count = decode.reduce((total, row) => total + row[0], 0);
  if (!count || count > maxSamples) return null;
  const composition = offsets
    ? runs(view, offsets, view.getUint8(offsets.start) === 1)
    : [[count, 0]];
  if (composition.reduce((total, row) => total + row[0], 0) !== count)
    return null;
  const times = new Float64Array(count);
  let dts = 0,
    frame = 0,
    row = 0,
    left = composition[0][0];
  for (const [samples, delta] of decode)
    for (let i = 0; i < samples; i++) {
      while (!left) left = composition[++row][0];
      times[frame++] = (dts + composition[row][1]) / mediaScale;
      dts += delta;
      left--;
    }
  return times.sort();
}
function applyEdits(view, box, times, movieScale, mediaScale) {
  if (!box) return times;
  const v1 = view.getUint8(box.start) === 1,
    stride = v1 ? 20 : 12;
  const count = view.getUint32(box.start + 4);
  if (count > 1024 || box.start + 8 + count * stride > box.end || !movieScale)
    return null;
  const result = [];
  let cursor = 0;
  for (let i = 0, p = box.start + 8; i < count; i++, p += stride) {
    const span =
      (v1 ? Number(view.getBigUint64(p)) : view.getUint32(p)) / movieScale;
    const mediaStart = v1
      ? Number(view.getBigInt64(p + 8))
      : view.getInt32(p + 4);
    if (view.getInt32(p + stride - 4) !== 65536) return null;
    if (mediaStart >= 0) {
      const from = mediaStart / mediaScale;
      const first = lowerBound(times, from - 1e-8);
      const past = span ? lowerBound(times, from + span - 1e-8) : times.length;
      for (let j = first; j < past; j++) {
        if (result.length >= maxSamples) return null;
        result.push(cursor + times[j] - from);
      }
    }
    cursor += span;
  }
  return Float64Array.from(result);
}
export async function readIndex(file, duration) {
  let at = 0;
  for (let i = 0; at + 8 <= file.size && i < 4096; i++) {
    const part = await file.slice(at, at + 16).arrayBuffer();
    const box = header(new DataView(part), 0, file.size - at);
    if (box.type !== "moov") {
      at += box.length;
      continue;
    }
    if (box.length > maxTableBytes) return null;
    const view = new DataView(
      await file.slice(at + box.head, at + box.length).arrayBuffer(),
    );
    const top = children(view, 0, view.byteLength);
    if (only(top, "mvex")) return null;
    const mvhd = only(top, "mvhd");
    if (!mvhd) return null;
    for (const track of top.filter((box) => box.type === "trak")) {
      const trackBoxes = children(view, track.start, track.end),
        mdia = only(trackBoxes, "mdia");
      if (!mdia) continue;
      const media = children(view, mdia.start, mdia.end),
        handler = only(media, "hdlr");
      if (!handler || typeAt(view, handler.start + 8) !== "vide") continue;
      const info = only(media, "minf"),
        mdhd = only(media, "mdhd");
      if (!info || !mdhd) continue;
      const stbl = only(children(view, info.start, info.end), "stbl");
      if (!stbl) continue;
      const mediaScale = scale(view, mdhd),
        times = presentationTimes(view, stbl, mediaScale);
      if (!times) continue;
      const edts = only(trackBoxes, "edts");
      const editList =
        edts && only(children(view, edts.start, edts.end), "elst");
      const visible = applyEdits(
        view,
        editList,
        times,
        scale(view, mvhd),
        mediaScale,
      );
      if (!visible?.length) continue;
      const clipped = visible.subarray(
        0,
        lowerBound(visible, duration - 0.000001),
      );
      if (!clipped.length || clipped[0] < -0.000001) return null;
      for (let j = 1; j < clipped.length; j++)
        if (clipped[j] <= clipped[j - 1]) return null;
      return clipped;
    }
    return null;
  }
  return null;
}
export function lowerBound(list, time) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
