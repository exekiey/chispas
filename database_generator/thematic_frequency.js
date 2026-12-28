const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const PYTHON = process.platform === "win32" ? "python" : "python3";
const NGRAMS_URL = "https://books.google.com/ngrams/json";
const frequencyCache = new Map();

async function getWordFrequency(word) {
  const script = [
    "import json, os",
    "from wordfreq import word_frequency",
    'print(json.dumps(word_frequency(os.environ["WORD"], "es")))',
  ].join("\n");

  let output;
  try {
    ({ stdout: output } = await execFileAsync(PYTHON, ["-c", script], {
      env: { ...process.env, WORD: word, PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" },
      maxBuffer: 1024 * 1024,
      encoding: "utf8",
    }));
  } catch (error) {
    const detail = error.stderr ? String(error.stderr).trim() : error.message;
    throw new Error(`No se pudo obtener wordfreq para "${word}": ${detail}`, { cause: error });
  }

  const frequency = Number(output.trim());
  if (!Number.isFinite(frequency) || frequency < 0) {
    throw new Error(`wordfreq devolvió una frecuencia inválida para "${word}".`);
  }
  return frequency;
}

async function getNgramFrequency(phrase, options = {}) {
  const params = new URLSearchParams({
    content: phrase,
    year_start: String(options.yearStart || 1800),
    year_end: String(options.yearEnd || 2019),
    corpus: "26",
    smoothing: "0",
  });
  const response = await fetch(`${NGRAMS_URL}?${params}`, {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Google Ngrams respondió HTTP ${response.status}.`);

  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error(`Google Ngrams devolvió una respuesta inválida para "${phrase}".`);
  }
  if (data.length === 0) {
    console.warn(`Google Ngrams no tiene datos para "${phrase}"; su frecuencia será 0.`);
    return 0;
  }
  const years = data[0]?.timeseries;
  if (!Array.isArray(years)) throw new Error(`Google Ngrams no devolvió datos para "${phrase}".`);
  for (let index = years.length - 1; index >= 0; index -= 1) {
    const frequency = Number(years[index]);
    if (Number.isFinite(frequency)) return frequency;
  }
  return 0;
}

function getAbsoluteFrequency(term, options = {}) {
  const normalized = String(term || "").trim().replace(/\s+/g, " ");
  if (!normalized) throw new Error("El término es obligatorio.");
  if (!frequencyCache.has(normalized)) {
    const frequency = normalized.split(" ").length > 1
      ? getNgramFrequency(normalized, options)
      : getWordFrequency(normalized);
    frequencyCache.set(normalized, frequency);
  }
  return frequencyCache.get(normalized);
}

async function getThematicFrequency(term, quota, options = {}) {
  const numericQuota = Number(quota);
  if (!Number.isFinite(numericQuota) || numericQuota < 0 || numericQuota > 1) {
    throw new Error("La cuota temática debe estar entre 0 y 1.");
  }
  const absoluteFrequency = await getAbsoluteFrequency(term, options);
  return {
    absoluteFrequency,
    quota: numericQuota,
    thematicFrequency: absoluteFrequency * numericQuota,
  };
}

module.exports = {
  getAbsoluteFrequency,
  getThematicFrequency,
};
