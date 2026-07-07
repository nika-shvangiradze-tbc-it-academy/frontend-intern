import * as pdfjsLib from "./lib/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL(
  "lib/pdf.worker.min.mjs"
);

const SCALE = 1.5;
const SENTENCE_JOINER = " ";

const pagesEl = document.getElementById("pages");
const loadingEl = document.getElementById("loading");
const errorEl = document.getElementById("error");
const sentenceInfoEl = document.getElementById("sentence-info");
const docTitleEl = document.getElementById("doc-title");

/** @type {{ text: string, start: number, end: number, tokens: TokenRef[] }[]} */
let sentences = [];
let currentSentenceIndex = 0;

/** @type {Map<number, { viewport: import("./lib/pdf.min.mjs").PageViewport, layer: HTMLElement }>} */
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

function splitIntoSentences(text) {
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
      const start = segment.index + leading;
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
    const start = match.index + leading;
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
 * @param {import("./lib/pdf.min.mjs").PDFDocumentProxy} pdf
 */
async function buildSentenceIndex(pdf) {
  let globalText = "";
  /** @type {TokenRef[]} */
  const tokens = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const items = await extractPageItems(page);

    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      if (globalText.length > 0) {
        globalText += SENTENCE_JOINER;
      }

      const start = globalText.length;
      globalText += items[itemIndex].str;
      const end = globalText.length;

      tokens.push({
        page: pageNum,
        itemIndex,
        start,
        end,
      });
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

function createHighlightBox(viewport, item) {
  const [vx, vy, vw, vh] = viewport.convertToViewportRectangle([
    item.x,
    item.y,
    item.x + item.width,
    item.y - item.height,
  ]);

  const left = Math.min(vx, vx + vw);
  const top = Math.min(vy, vy + vh);
  const width = Math.abs(vw);
  const height = Math.abs(vh);

  const box = document.createElement("div");
  box.className = "sentence-highlight";
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.style.width = `${Math.max(width, 4)}px`;
  box.style.height = `${Math.max(height, 4)}px`;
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

  const pagesToScroll = new Set();

  for (const token of sentence.tokens) {
    const pageData = pageLayers.get(token.page);
    if (!pageData) {
      continue;
    }

    const item = pageData.items[token.itemIndex];
    if (!item) {
      continue;
    }

    pageData.layer.append(createHighlightBox(pageData.viewport, item));
    pagesToScroll.add(token.page);
  }

  const firstPage = Math.min(...pagesToScroll);
  const pageEl = pagesEl.querySelector(`[data-page="${firstPage}"]`);
  if (pageEl) {
    pageEl.scrollIntoView({ behavior: "smooth", block: "center" });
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

    await buildSentenceIndex(pdf);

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
