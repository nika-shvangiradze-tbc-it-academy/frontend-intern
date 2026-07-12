import * as pdfjsLib from "./lib/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL(
  "lib/pdf.worker.min.mjs"
);

const SCALE = 1.5;
const SENTENCE_JOINER = " ";
/** Marks a layout break that must start a new navigable unit. */
const HARD_BREAK = "\n";

const pagesEl = document.getElementById("pages");
const loadingEl = document.getElementById("loading");
const errorEl = document.getElementById("error");
const sentenceInfoEl = document.getElementById("sentence-info");
const docTitleEl = document.getElementById("doc-title");

/** @type {{ text: string, start: number, end: number, tokens: TokenRef[] }[]} */
let sentences = [];
let currentSentenceIndex = 0;

/** @type {Map<number, { viewport: import("./lib/pdf.min.mjs").PageViewport, layer: HTMLElement, items: TextItemData[] }>} */
const pageLayers = new Map();

/**
 * @typedef {Object} TokenRef
 * @property {number} page
 * @property {number} itemIndex
 * @property {number} start
 * @property {number} end
 */

/**
 * @typedef {Object} TextItemData
 * @property {string} str
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

function getPdfUrl() {
  const params = new URLSearchParams(window.location.search);
  const url = params.get("url");
  if (!url) {
    throw new Error("PDF URL ვერ მოიძებნა.");
  }
  return url;
}

/**
 * @param {string} text
 * @param {number} baseOffset
 */
function segmentTextBlock(text, baseOffset) {
  if (!text.trim()) {
    return [];
  }

  if (typeof Intl !== "undefined" && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
    const result = [];

    for (const segment of segmenter.segment(text)) {
      const trimmed = segment.segment.trim();
      if (!trimmed) {
        continue;
      }

      const leading = segment.segment.length - segment.segment.trimStart().length;
      const start = baseOffset + segment.index + leading;
      const end = start + trimmed.length;

      result.push({
        text: trimmed,
        start,
        end,
      });
    }

    if (result.length > 0) {
      return result;
    }
  }

  const fallback = [];
  const regex = /[^.!?…]+[.!?…]+(?:\s+|$)|[^.!?…]+$/g;
  let match;

  while ((match = regex.exec(text)) !== null) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }

    const leading = raw.length - raw.trimStart().length;
    const start = baseOffset + match.index + leading;
    const end = start + trimmed.length;

    fallback.push({
      text: trimmed,
      start,
      end,
    });
  }

  return fallback;
}

/**
 * Split on layout hard-breaks first, then into sentences inside each block.
 * This keeps headers/contact lines separate when they lack `.!?`.
 * @param {string} text
 */
function splitIntoSentences(text) {
  if (!text.trim()) {
    return [];
  }

  const result = [];
  let offset = 0;
  const blocks = text.split(HARD_BREAK);

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    result.push(...segmentTextBlock(block, offset));
    offset += block.length + (i < blocks.length - 1 ? HARD_BREAK.length : 0);
  }

  return result;
}

/** Line endings that usually mean the sentence continues on the next line. */
const CONTINUATION_TAIL =
  /(?:^|[\s,;:])(by|the|a|an|of|to|for|with|and|or|in|on|at|from|as|into|through|via|vs\.?|mr\.?|mrs\.?|dr\.?|ms\.?|prof\.?)$/i;

/**
 * Soft-wrap when the next line continues the same sentence (including wraps
 * like "...issues by" → "40%...documentation.").
 * Otherwise start a new navigable unit (name, title, phone, next bullet, etc.).
 * @param {TextItemData} prev
 * @param {TextItemData} next
 * @param {string} prevLineText
 * @param {boolean} pageChanged
 */
function shouldSoftWrap(prev, next, prevLineText, pageChanged) {
  if (pageChanged) {
    return false;
  }

  const gap = Math.abs(prev.y - next.y);
  const lineSize = Math.max(prev.height, next.height);
  const trimmedPrev = prevLineText.trim();
  const nextText = next.str.trim();

  if (!trimmedPrev || !nextText) {
    return false;
  }

  // Large horizontal jump ≈ moved into another column.
  if (next.x > prev.x + prev.width + lineSize * 4) {
    return false;
  }

  // Distinct block spacing (section gap), not normal line wrap.
  if (gap > lineSize * 1.85) {
    return false;
  }

  // Finished sentence — do not pull the next line in.
  if (/[.!?…]"?$/.test(trimmedPrev)) {
    return false;
  }

  // Next visual bullet / list marker → new unit.
  if (/^[•●○■▪▫∙‣*]/.test(nextText)) {
    return false;
  }

  if (/[-–—]$/.test(trimmedPrev) || /[,:;]$/.test(trimmedPrev)) {
    return true;
  }

  // "...issues by" / "...through" etc. wrapping mid-phrase.
  if (CONTINUATION_TAIL.test(trimmedPrev)) {
    return true;
  }

  // Wrapped prose continuing with lowercase.
  if (/^[a-zა-ჰ]/.test(nextText)) {
    return true;
  }

  // Long line wrapping onto "40%..." / "API..." — keep through the period.
  if (trimmedPrev.length >= 28 && gap <= lineSize * 1.7) {
    return true;
  }

  return false;
}

/**
 * @param {TextItemData} prev
 * @param {TextItemData} next
 */
function isSameLine(prev, next) {
  const threshold = Math.min(prev.height, next.height) * 0.5;
  if (Math.abs(prev.y - next.y) > threshold) {
    return false;
  }

  // Same baseline but far to the right ≈ other column, not the same text run.
  const lineSize = Math.max(prev.height, next.height);
  if (next.x > prev.x + prev.width + lineSize * 4) {
    return false;
  }

  return true;
}

/**
 * @param {import("./lib/pdf.min.mjs").PDFPageProxy} page
 * @returns {Promise<TextItemData[]>}
 */
async function extractPageItems(page) {
  const textContent = await page.getTextContent();
  /** @type {TextItemData[]} */
  const items = [];

  for (const item of textContent.items) {
    if (!("str" in item) || !item.str) {
      continue;
    }

    const transform = item.transform;
    const fontHeight = Math.hypot(transform[2], transform[3]) || 12;

    items.push({
      str: item.str,
      x: transform[4],
      y: transform[5],
      width: item.width || item.str.length * fontHeight * 0.5,
      height: fontHeight,
    });
  }

  return items;
}

/**
 * Build global text with hard breaks between unrelated layout lines,
 * so Tab navigates one sentence/line at a time.
 * @param {Map<number, TextItemData[]>} pageItems
 */
function buildSentenceIndexFromItems(pageItems) {
  let globalText = "";
  /** @type {TokenRef[]} */
  const tokens = [];
  /** @type {TextItemData | null} */
  let prevItem = null;
  let prevPage = 0;
  let currentLineText = "";

  const pageNums = [...pageItems.keys()].sort((a, b) => a - b);

  for (const pageNum of pageNums) {
    const items = pageItems.get(pageNum) || [];

    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      const item = items[itemIndex];

      if (globalText.length > 0 && prevItem) {
        const pageChanged = pageNum !== prevPage;

        if (!pageChanged && isSameLine(prevItem, item)) {
          globalText += SENTENCE_JOINER;
          currentLineText += SENTENCE_JOINER + item.str;
        } else if (shouldSoftWrap(prevItem, item, currentLineText, pageChanged)) {
          globalText += SENTENCE_JOINER;
          currentLineText = item.str;
        } else {
          globalText += HARD_BREAK;
          currentLineText = item.str;
        }
      } else {
        currentLineText = item.str;
      }

      const start = globalText.length;
      globalText += item.str;
      const end = globalText.length;

      tokens.push({
        page: pageNum,
        itemIndex,
        start,
        end,
      });

      prevItem = item;
      prevPage = pageNum;
    }
  }

  const rawSentences = splitIntoSentences(globalText);

  sentences = rawSentences.map((sentence) => ({
    ...sentence,
    tokens: tokens.filter(
      (token) => token.end > sentence.start && token.start < sentence.end
    ),
  }));

  if (sentences.length === 0 && globalText.trim()) {
    sentences = [
      {
        text: globalText.trim(),
        start: 0,
        end: globalText.length,
        tokens,
      },
    ];
  }
}

/**
 * @param {import("./lib/pdf.min.mjs").PDFPageProxy} page
 * @param {number} pageNum
 * @param {TextItemData[]} items
 */
async function renderPage(page, pageNum, items) {
  const viewport = page.getViewport({ scale: SCALE });

  const wrapper = document.createElement("div");
  wrapper.className = "page-wrapper";
  wrapper.dataset.page = String(pageNum);

  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;

  const highlightLayer = document.createElement("div");
  highlightLayer.className = "highlight-layer";
  highlightLayer.style.width = `${viewport.width}px`;
  highlightLayer.style.height = `${viewport.height}px`;

  wrapper.append(canvas, highlightLayer);
  pagesEl.append(wrapper);

  const context = canvas.getContext("2d");
  await page.render({ canvasContext: context, viewport }).promise;

  pageLayers.set(pageNum, {
    viewport,
    layer: highlightLayer,
    items,
  });
}

function clearHighlights() {
  for (const { layer } of pageLayers.values()) {
    layer.replaceChildren();
  }
}

/**
 * Highlights only the overlapping portion of a PDF text item within the sentence.
 * @param {import("./lib/pdf.min.mjs").PageViewport} viewport
 * @param {TextItemData} item
 * @param {TokenRef} token
 * @param {{ start: number, end: number }} sentence
 */
function createHighlightBox(viewport, item, token, sentence) {
  const tokenLength = Math.max(token.end - token.start, 1);
  const overlapStart = Math.max(token.start, sentence.start);
  const overlapEnd = Math.min(token.end, sentence.end);
  const startRatio = (overlapStart - token.start) / tokenLength;
  const endRatio = (overlapEnd - token.start) / tokenLength;

  if (endRatio <= startRatio) {
    return null;
  }

  // PDF y grows upward; glyphs sit mostly above the baseline.
  const x1 = item.x + item.width * startRatio;
  const x2 = item.x + item.width * endRatio;
  const yBottom = item.y - item.height * 0.2;
  const yTop = item.y + item.height * 0.85;

  const [vx1, vy1, vx2, vy2] = viewport.convertToViewportRectangle([
    x1,
    yBottom,
    x2,
    yTop,
  ]);

  const left = Math.min(vx1, vx2);
  const top = Math.min(vy1, vy2);
  const width = Math.abs(vx2 - vx1);
  const height = Math.abs(vy2 - vy1);

  if (width < 1 || height < 1) {
    return null;
  }

  const box = document.createElement("div");
  box.className = "sentence-highlight";
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.style.width = `${width}px`;
  box.style.height = `${height}px`;
  return box;
}

function highlightSentence(index) {
  if (sentences.length === 0) {
    sentenceInfoEl.textContent = "ტექსტი ვერ მოიძებნა";
    return;
  }

  currentSentenceIndex = ((index % sentences.length) + sentences.length) % sentences.length;
  const sentence = sentences[currentSentenceIndex];

  clearHighlights();

  /** @type {HTMLElement | null} */
  let firstBox = null;

  for (const token of sentence.tokens) {
    const pageData = pageLayers.get(token.page);
    if (!pageData) {
      continue;
    }

    const item = pageData.items[token.itemIndex];
    if (!item || !item.str.trim()) {
      continue;
    }

    const box = createHighlightBox(pageData.viewport, item, token, sentence);
    if (!box) {
      continue;
    }

    pageData.layer.append(box);
    if (!firstBox) {
      firstBox = box;
    }
  }

  // Scroll only if needed, and only by the smallest amount that keeps the sentence visible.
  if (firstBox) {
    firstBox.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }

  sentenceInfoEl.textContent = `წინადადება ${currentSentenceIndex + 1} / ${sentences.length}`;
}

function goToNextSentence() {
  highlightSentence(currentSentenceIndex + 1);
}

function goToPreviousSentence() {
  highlightSentence(currentSentenceIndex - 1);
}

function bindKeyboardNavigation() {
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Tab") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (event.shiftKey) {
        goToPreviousSentence();
      } else {
        goToNextSentence();
      }
    },
    true
  );

  window.focus();
  document.body.focus();
}

function showError(message) {
  loadingEl.hidden = true;
  errorEl.hidden = false;
  errorEl.textContent = message;
}

async function init() {
  try {
    const pdfUrl = getPdfUrl();
    const fileName = decodeURIComponent(pdfUrl.split("/").pop() || "document.pdf");
    docTitleEl.textContent = fileName;
    docTitleEl.title = pdfUrl;

    const loadingTask = pdfjsLib.getDocument({
      url: pdfUrl,
      withCredentials: pdfUrl.startsWith("http"),
    });

    const pdf = await loadingTask.promise;
    loadingEl.hidden = true;

    /** @type {Map<number, TextItemData[]>} */
    const pageItems = new Map();

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const items = await extractPageItems(page);
      pageItems.set(pageNum, items);
      await renderPage(page, pageNum, items);
    }

    buildSentenceIndexFromItems(pageItems);

    if (sentences.length === 0) {
      showError(
        "ამ PDF-ში ტექსტი ვერ მოიძებნა. შესაძლოა დოკუმენტი სკანირებული იყოს."
      );
      return;
    }

    bindKeyboardNavigation();
    highlightSentence(0);
  } catch (error) {
    console.error(error);
    showError(`შეცდომა PDF-ის ჩატვირთვისას: ${error.message}`);
  }
}

init();
