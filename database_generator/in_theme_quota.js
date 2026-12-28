
const { sinonimos } = require("./theme_synonym");

const API_URL = "https://es.wikipedia.org/w/api.php";
const USER_AGENT = "Chispas/1.0 (uso educativo)";

const MAX_PAGES = 10;
const RESULTS_PER_PAGE = 50;
const RETRIES = 6;
const CONTEXT_WORDS = 50;
const relatedWordsCache = new Map();

function normalize(text) {
  return String(text)
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("es");
}

function normalizeForComparison(text) {
  return String(text)
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

function createOccurrenceKey(pageId, occurrence) {
  const context = occurrence.map((token) => token.text).join(" ");
  return `${pageId}:${normalize(context)}`;
}

function validateAnchorWords(words, name) {
  if (!Array.isArray(words)) {
    throw new Error(`${name} debe proporcionarse como una lista.`);
  }

  const seen = new Set();
  const result = [];
  for (const word of words) {
    if (typeof word !== "string") throw new Error(`Cada elemento de ${name} debe ser texto.`);
    const value = word.trim().replace(/\s+/g, " ");
    if (!value) throw new Error(`${name} no puede contener elementos vacíos.`);
    const key = normalize(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function getAutomaticRelatedWords(theme) {
  const key = normalize(theme);
  if (!relatedWordsCache.has(key)) {
    const pending = sinonimos(theme).then((words) =>
      validateAnchorWords(words, "relatedWords")
    );
    relatedWordsCache.set(key, pending.catch((error) => {
      relatedWordsCache.delete(key);
      throw error;
    }));
  }
  return relatedWordsCache.get(key);
}

function decodeHtml(text) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function tokenizeSnippet(html) {
  let text = String(html || "")
    .replace(/<span class="searchmatch">/g, "\u0001")
    .replace(/<\/span>/g, "\u0002")
    .replace(/<[^>]+>/g, "");

  text = decodeHtml(text);

  const tokens = [];
  const pattern = /\u0001([^\u0002]*)\u0002|[\p{L}\p{N}]+/gu;

  for (const match of text.matchAll(pattern)) {
    const highlighted = match[1] !== undefined;
    const words = (highlighted ? match[1] : match[0])
      .match(/[\p{L}\p{N}]+/gu) || [];

    for (const word of words) {
      tokens.push({ text: word, highlighted });
    }
  }

  return tokens;
}

function tokensFor(text) {
  return normalize(text).match(/[\p{L}\p{N}]+/gu) || [];
}

function matchesAt(tokens, phrase, start) {
  if (start + phrase.length > tokens.length) return false;

  for (let index = 0; index < phrase.length; index += 1) {
    const actual = normalize(tokens[start + index].text);
    const expected = phrase[index];

    if (
      actual !== expected &&
      actual !== `${expected}s` &&
      actual !== `${expected}es`
    ) {
      return false;
    }
  }

  return true;
}

function analyzeOccurrence(occurrence, theme, anchors) {
  const context = occurrence.map((token) => ({
    text: token.text,
    highlighted: token.highlighted,
  }));

  const targetIndices = context
    .map((token, index) => token.highlighted ? index : -1)
    .filter((index) => index >= 0);

  const firstTarget = targetIndices[0] ?? -1;
  const lastTarget = targetIndices[targetIndices.length - 1] ?? -1;

  const phrases = [
    ...anchors.map((anchor) => ({
      phrase: anchor,
      tokens: tokensFor(anchor),
    })),
    {
      phrase: theme,
      tokens: tokensFor(theme),
    },
  ].filter((item) => item.tokens.length);

  const matches = [];
  const seen = new Set();

  for (let start = 0; start < context.length; start += 1) {
    for (const phrase of phrases) {
      if (!matchesAt(context, phrase.tokens, start)) continue;

      const end = start + phrase.tokens.length;
      const key = `${start}:${end}`;

      if (seen.has(key)) continue;
      seen.add(key);

      let position = "dentro";

      if (end <= firstTarget) {
        position = "antes";
      } else if (start > lastTarget) {
        position = "después";
      }

      matches.push({
        phrase: phrase.phrase,
        position,
        context: context
          .slice(start, end)
          .map((token) => token.text)
          .join(" "),
      });
    }
  }

  const validMatches = matches.filter(
    (match) => match.position !== "dentro"
  );

  return {
    text: context.map((token) => token.text).join(" "),
    matches,
    hasTheme: validMatches.length > 0,
    validMatches,
  };
}

function countQuota(occurrences, theme, anchors) {
  const analyses = occurrences.map((occurrence) =>
    analyzeOccurrence(occurrence, theme, anchors)
  );

  const themeUses = analyses.filter(
    (analysis) => analysis.hasTheme
  ).length;

  return {
    analyzedUses: occurrences.length,
    themeUses,
    quota: occurrences.length ? themeUses / occurrences.length : 0,
  };
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function requestWikipedia(url, silent = false) {
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    let response;

    try {
      response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      if (attempt === RETRIES - 1) throw error;

      const delay = 1000 * (2 ** attempt);

      if (!silent) console.log(`Error de conexión. Reintentando en ${delay} ms...`);
      await wait(delay);
      continue;
    }

    if (response.ok) return response.json();

    if (
      ![429, 502, 503, 504].includes(response.status) ||
      attempt === RETRIES - 1
    ) {
      throw new Error(`Wikipedia respondió HTTP ${response.status}.`);
    }

    const retryAfter = Number(response.headers.get("Retry-After"));

    const delay = Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : 1000 * (2 ** attempt);

    if (response.status === 429) {
      console.warn(`Wikipedia respondió HTTP 429. Reintentando en ${delay} ms...`);
    } else if (!silent) {
      console.log(`HTTP ${response.status}. Reintentando en ${delay} ms...`);
    }
    await wait(delay);
  }

  throw new Error("No se pudo completar la consulta a Wikipedia.");
}

async function getInThemeQuota(word, theme, options = {}) {
  const target = String(word || "").trim();
  const themeName = String(theme || "").trim();

  if (!target || !themeName) {
    throw new Error("La palabra y el tema son obligatorios.");
  }

  const requestedUses = options.numberOfUses ?? 100;

  if (
    !Number.isFinite(Number(requestedUses)) ||
    Number(requestedUses) < 1
  ) {
    throw new Error("El número de usos debe ser un entero positivo.");
  }

  const maximumUses = Math.floor(Number(requestedUses));
  const isProperNoun = options.isProperNoun ?? false;
  const silent = options.silent ?? false;
  const log = (...args) => {
    if (!silent) console.log(...args);
  };

  const relatedWords = options.relatedWords === undefined
    ? await getAutomaticRelatedWords(themeName)
    : validateAnchorWords(options.relatedWords, "relatedWords");
  const instances = options.instances === undefined
    ? []
    : validateAnchorWords(options.instances, "instances");
  const anchors = validateAnchorWords(
    [...relatedWords, ...instances],
    "anchors"
  );
  const occurrences = [];
  const seenOccurrenceKeys = new Set();
  const processedArticles = new Set();
  let offset = 0;

  log("\n========================================");
  log(`BÚSQUEDA: "${target}"`);
  log(`TEMA: "${themeName}"`);
  log(`RELATED WORDS: ${relatedWords.join(", ")}`);
  log(`INSTANCES: ${instances.join(", ")}`);
  log(`ANCLAS: ${anchors.join(", ")}`);
  log(`MÁXIMO DE APARICIONES: ${maximumUses}`);
  log(`NOMBRE PROPIO: ${isProperNoun}`);
  log(
    `MODO: ${isProperNoun ? "Ignora mayúsculas/minúsculas" : "Solo acepta minúsculas"}`
  );
  log(`CONTEXTO: ${CONTEXT_WORDS} palabras anteriores y posteriores`);
  log("========================================\n");

  for (
    let page = 0;
    page < MAX_PAGES && occurrences.length < maximumUses;
    page += 1
  ) {
    const params = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: `"${target}"`,
      srnamespace: "0",
      srlimit: String(RESULTS_PER_PAGE),
      sroffset: String(offset),
      srprop: "snippet",
      format: "json",
      formatversion: "2",
    });

    log(`\nConsultando página ${page + 1}/${MAX_PAGES}...`);
    log(`Offset: ${offset}`);

    const data = await requestWikipedia(`${API_URL}?${params}`, silent);
    const articles = data.query?.search || [];

    log(`Artículos encontrados: ${articles.length}`);

    for (const article of articles) {
      if (processedArticles.has(article.pageid)) {
        log(
          `Artículo duplicado ignorado: ${article.title} (${article.pageid})`
        );
        continue;
      }

      processedArticles.add(article.pageid);

      const tokens = tokenizeSnippet(article.snippet);

      for (let index = 0; index < tokens.length;) {
        if (!tokens[index].highlighted) {
          index += 1;
          continue;
        }

        let targetEnd = index + 1;

        while (
          targetEnd < tokens.length &&
          tokens[targetEnd].highlighted
        ) {
          targetEnd += 1;
        }

        const highlightedText = tokens
          .slice(index, targetEnd)
          .map((token) => token.text)
          .join(" ");

        const normalizedHighlighted = normalizeForComparison(highlightedText);
        const normalizedTarget = normalizeForComparison(target);

        const matchesTarget = isProperNoun
          ? normalizedHighlighted.toLocaleLowerCase("es") ===
            normalizedTarget.toLocaleLowerCase("es")
          : normalizedHighlighted === normalizedTarget &&
            highlightedText === highlightedText.toLocaleLowerCase("es");

        if (matchesTarget) {
          const start = Math.max(0, index - CONTEXT_WORDS);
          const end = Math.min(
            tokens.length,
            targetEnd + CONTEXT_WORDS
          );

          const targetStartInContext = index - start;
          const targetEndInContext = targetEnd - start;
          const occurrence = tokens
            .slice(start, end)
            .map((token, contextIndex) => ({
              ...token,
              highlighted:
                contextIndex >= targetStartInContext &&
                contextIndex < targetEndInContext,
            }));
          const occurrenceKey = createOccurrenceKey(article.pageid, occurrence);

          if (seenOccurrenceKeys.has(occurrenceKey)) {
            index = targetEnd;
            continue;
          }

          seenOccurrenceKeys.add(occurrenceKey);
          const analysis = analyzeOccurrence(
            occurrence,
            themeName,
            anchors
          );

          occurrences.push(occurrence);

          if (!analysis.hasTheme) {
            log("\n----------------------------------------");
            log(`APARICIÓN ${occurrences.length}`);
            log(`Artículo: ${article.title}`);
            log(`ID: ${article.pageid}`);
            log(`URL: https://es.wikipedia.org/?curid=${article.pageid}`);
            log(`Palabra encontrada: "${highlightedText}"`);
            log(`Contexto: ...${analysis.text}...`);

            if (analysis.matches.length > 0) {
              log("\nPalabras del tema encontradas:");

              for (const match of analysis.matches) {
                log(
                  `  - "${match.phrase}": ${match.position} de "${target}"`
                );
                log(`    Coincidencia: "${match.context}"`);
              }
            } else {
              log("\nNo se encontraron palabras de las anclas.");
            }

            log("\nRESULTADO: NO CONTIENE EL TEMA");
          }

          if (occurrences.length >= maximumUses) break;
        }

        index = targetEnd;
      }

      if (occurrences.length >= maximumUses) break;
    }

    const nextOffset = data.continue?.sroffset;

    if (nextOffset === undefined) break;

    offset = nextOffset;
    await wait(options.pauseBetweenPagesMs ?? 1000);
  }

  const result = {
    word: target,
    theme: themeName,
    isProperNoun,
    uniqueArticles: processedArticles.size,
    relatedWords,
    instances,
    anchors,
    ...countQuota(occurrences, themeName, anchors),
  };

  log("\n========================================");
  log("RESULTADO FINAL");
  log(`Palabra: ${result.word}`);
  log(`Tema: ${result.theme}`);
  log(`Artículos únicos: ${result.uniqueArticles}`);
  log(`Apariciones analizadas: ${result.analyzedUses}`);
  log(`Apariciones relacionadas: ${result.themeUses}`);
  log(`Cuota: ${(result.quota * 100).toFixed(2)}%`);
  log("========================================\n");

  return result;
}

module.exports = {
  countQuota,
  createOccurrenceKey,
  getInThemeQuota,
};

if (require.main === module) {
  async function main() {
    try {
      const result = await getInThemeQuota("magenta", "color", {
        numberOfUses: 100,
        isProperNoun: false,
        relatedWords: [
            "tono",
            "matiz",
            "tinte",
            "saturación",
            "croma",
            "coloración",
            "pigmento",
            "coloreado",
        ],
        pauseBetweenPagesMs: 1000,
      });

      console.log("OBJETO DEVUELTO:");
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error("ERROR:", error);
      process.exitCode = 1;
    }
  }

  main();
}
