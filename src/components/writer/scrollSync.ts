import { useEffect } from "react";

type Pair = [number, number];

const MIRROR_STYLES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariantLigatures",
  "letterSpacing",
  "lineHeight",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "tabSize",
  "textIndent",
  "wordSpacing",
] as const;

const LOCK_MS = 120;
const BOX_SLACK = 2;

let cache: { key: string; offsets: Map<number, number> } | null = null;

function editorOffsets(area: HTMLTextAreaElement, lines: number[]) {
  const key = `${area.clientWidth}\u0000${lines.join(",")}\u0000${area.value}`;
  if (cache?.key === key) return cache.offsets;

  const mirror = document.createElement("div");
  const style = getComputedStyle(area);
  for (const name of MIRROR_STYLES) mirror.style[name] = style[name];
  Object.assign(mirror.style, {
    position: "absolute",
    top: "0",
    left: "-9999px",
    visibility: "hidden",
    boxSizing: "border-box",
    width: `${area.clientWidth}px`,
    border: "0",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });

  const wanted = new Set(lines);
  const markers = new Map<number, HTMLSpanElement>();
  area.value.split("\n").forEach((text, i) => {
    if (wanted.has(i + 1)) {
      const marker = document.createElement("span");
      markers.set(i + 1, marker);
      mirror.append(marker);
    }
    mirror.append(`${text}\n`);
  });

  document.body.append(mirror);
  const offsets = new Map(
    [...markers].map(([line, marker]) => [line, marker.offsetTop]),
  );
  mirror.remove();
  cache = { key, offsets };
  return offsets;
}

function previewAnchors(box: HTMLElement) {
  const origin = box.getBoundingClientRect().top - box.scrollTop;
  const anchors = new Map<number, number>();
  for (const el of box.querySelectorAll<HTMLElement>("[data-line]")) {
    const line = Number(el.dataset.line);
    if (!line || anchors.has(line) || el.offsetParent === null) continue;
    anchors.set(line, el.getBoundingClientRect().top - origin);
  }
  return [...anchors].sort((a, b) => a[0] - b[0]);
}

function buildPairs(
  area: HTMLTextAreaElement,
  box: HTMLElement,
  areaSlack: number,
) {
  const areaMax = area.scrollHeight - area.clientHeight;
  const boxEnd = box.scrollHeight - box.clientHeight;
  if (areaMax <= 0 || boxEnd <= 0) return null;
  const areaEnd = Math.max(1, areaMax - areaSlack);

  const anchors = previewAnchors(box);
  const offsets = editorOffsets(
    area,
    anchors.map(([line]) => line),
  );
  const pairs: Pair[] = [[0, 0]];
  for (const [line, y] of anchors) {
    const x = offsets.get(line);
    if (x === undefined) continue;
    const [lastX, lastY] = pairs[pairs.length - 1];
    if (x > lastX && y > lastY && x < areaEnd && y < boxEnd) pairs.push([x, y]);
  }
  pairs.push([areaEnd, boxEnd]);
  return pairs;
}

function project(pairs: Pair[], value: number, from: 0 | 1) {
  const to = from === 0 ? 1 : 0;
  for (let i = 0; i < pairs.length - 1; i++) {
    const a = pairs[i];
    const b = pairs[i + 1];
    if (value > b[from]) continue;
    const t = (value - a[from]) / (b[from] - a[from]);
    return a[to] + Math.max(0, t) * (b[to] - a[to]);
  }
  return pairs[pairs.length - 1][to];
}

/**
 * Keeps the editor and the preview scrolled to the same place by matching
 * each top-level block's source line with its rendered position.
 */
export function useScrollSync(
  area: HTMLTextAreaElement | null,
  box: HTMLElement | null,
  enabled: boolean,
) {
  useEffect(() => {
    if (!enabled || !area || !box) return;
    let locked: { el: HTMLElement; until: number } | null = null;
    let frame = 0;

    const style = getComputedStyle(area);
    const areaSlack =
      parseFloat(style.paddingBottom) + parseFloat(style.lineHeight);
    const atEnd = (el: HTMLElement, slack: number) =>
      el.scrollTop >= el.scrollHeight - el.clientHeight - slack;
    let boxPinned = atEnd(box, BOX_SLACK);

    const sync = (source: HTMLElement) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (area.scrollHeight <= area.clientHeight) return;
        const target = source === area ? box : area;
        let next: number;
        if (source === box && atEnd(box, BOX_SLACK)) {
          next = area.scrollHeight - area.clientHeight;
        } else {
          const pairs = buildPairs(area, box, areaSlack);
          if (!pairs) return;
          next = Math.round(
            project(pairs, source.scrollTop, source === area ? 0 : 1),
          );
        }
        if (Math.abs(target.scrollTop - next) < 1) return;
        locked = { el: target, until: performance.now() + LOCK_MS };
        target.scrollTop = next;
      });
    };

    const onScroll = (source: HTMLElement) => () => {
      if (source === box) boxPinned = atEnd(box, BOX_SLACK);
      if (locked?.el === source && performance.now() < locked.until) return;
      locked = null;
      sync(source);
    };
    const onArea = onScroll(area);
    const onBox = onScroll(box);
    area.addEventListener("scroll", onArea, { passive: true });
    box.addEventListener("scroll", onBox, { passive: true });

    const resize = new ResizeObserver(() => {
      if (boxPinned) {
        locked = { el: box, until: performance.now() + LOCK_MS };
        box.scrollTop = box.scrollHeight;
      } else sync(area);
    });
    const article = box.querySelector("article");
    if (article) resize.observe(article);
    resize.observe(area);

    return () => {
      cancelAnimationFrame(frame);
      area.removeEventListener("scroll", onArea);
      box.removeEventListener("scroll", onBox);
      resize.disconnect();
    };
  }, [area, box, enabled]);
}
