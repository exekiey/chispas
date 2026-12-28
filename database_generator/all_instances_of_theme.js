const API_URL = "https://www.wikidata.org/w/api.php";
const SPARQL_URL = "https://query.wikidata.org/sparql";
const USER_AGENT = "Chispas/1.0 (uso educativo)";
const RESULTS_PER_PAGE = 1000;
const RETRIES = 5;
// Mínimo de Wikipedias/proyectos que enlazan un elemento. Súbelo para quedarte con lo más conocido.
const MIN_SITELINKS = 5;
const NON_CONCEPT_DESCRIPTION =
  /\b(album|revista|pelicula|cancion|videojuego|banda|programa de television|filmado)\b/u;
const CONCEPT_DESCRIPTION =
  /\b(grupo|conjunto|organismo|impresion|propiedad|cualidad|fenomeno|clase|categoria|tipo|color|animal)\b/u;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function requestJson(url) {
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/sparql-results+json, application/json" },
        signal: AbortSignal.timeout(65000),
      });
    } catch (error) {
      if (attempt === RETRIES - 1) throw error;
      await wait(1000 * (attempt + 1));
      continue;
    }

    if (response.ok) return response.json();
    if (![429, 502, 503, 504].includes(response.status) || attempt === RETRIES - 1) {
      throw new Error(`Wikidata respondió HTTP ${response.status}`);
    }

    const retryAfter = Number(response.headers.get("Retry-After"));
    await wait(Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : 1000 * (attempt + 1));
  }
  throw new Error("No se pudo completar la consulta a Wikidata.");
}

async function resolveThemeEntity(theme, language = "es") {
  const name = String(theme || "").trim();
  if (!name) throw new Error("El tema es obligatorio.");

  const words = name.split(/\s+/);
  const candidates = new Set([
    words.map((word) => word.replace(/es$/i, "")).join(" "),
    words.map((word) => word.replace(/s$/i, "")).join(" "),
    name,
  ]);

  let results = [];
  let searched = name;
  for (const candidate of candidates) {
    const params = new URLSearchParams({
      action: "wbsearchentities",
      search: candidate,
      language,
      uselang: language,
      type: "item",
      limit: "10",
      format: "json",
    });
    const data = await requestJson(`${API_URL}?${params}`);
    results = data.search || [];
    searched = candidate;
    if (results.length) break;
  }
  if (!results.length) throw new Error(`No se encontró el tema "${name}" en Wikidata.`);

  const normalize = (text) => String(text || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase(language)
    .trim();
  const singularize = (text) => text
    .split(/\s+/)
    .map((word) => word.replace(/s$/, "").replace(/e$/, ""))
    .join(" ");
  const normalizedName = normalize(searched);
  const entity = results
    .map((result, index) => {
      const label = normalize(result.label);
      const aliases = (result.aliases || []).map(normalize);
      const match = normalize(result.match?.text);
      const description = normalize(result.description);
      let score = results.length - index;
      if (label === normalizedName) score += 100;
      if (aliases.some((alias) => alias === normalizedName) || match === normalizedName) score += 80;
      if (
        singularize(label) === singularize(normalizedName) ||
        aliases.some((alias) => singularize(alias) === singularize(normalizedName)) ||
        singularize(match) === singularize(normalizedName)
      ) score += 70;
      if (NON_CONCEPT_DESCRIPTION.test(description)) score -= 200;
      if (CONCEPT_DESCRIPTION.test(description)) score += 20;
      return { result, score };
    })
    .sort((left, right) => right.score - left.score)[0].result;
  if (!/^Q\d+$/.test(entity.id || "")) {
    throw new Error(`Wikidata devolvió un identificador inválido para "${name}".`);
  }
  return { id: entity.id, label: entity.label || name };
}

// "subclases": tipos (violín, piano...). "instancias": ejemplares concretos (España, Smaug...).
const RELATIONS = {
  subclases: (id) => `?item wdt:P279+ wd:${id}.`,
  instancias: (id) => `?item wdt:P31/wdt:P279* wd:${id}.`,
  ambos: (id) => `{ ?item wdt:P279+ wd:${id}. } UNION { ?item wdt:P31/wdt:P279* wd:${id}. }`,
};

function createThemeQuery(entityId, language, offset, mode, minSitelinks, limit) {
  if (!/^Q\d+$/.test(entityId)) throw new Error("El QID del tema no es válido.");
  return `
    SELECT DISTINCT ?label WHERE {
      ${RELATIONS[mode](entityId)}
      ?item wikibase:sitelinks ?sitelinks;
            rdfs:label ?label.
      FILTER(?sitelinks >= ${minSitelinks})
      FILTER(lang(?label) = "${language}")
    }
    ORDER BY LCASE(STR(?label)) STR(?label)
    LIMIT ${limit}
    OFFSET ${offset}
  `;
}

async function getAllInstancesOfTheme(theme, options = {}) {
  const language = options.language || "es";
  if (!/^[a-z-]+$/.test(language)) throw new Error("El idioma solicitado no es válido.");
  const mode = options.mode || "subclases";
  if (!Object.hasOwn(RELATIONS, mode)) throw new Error("El modo solicitado no es válido.");
  const minSitelinks = options.minSitelinks ?? MIN_SITELINKS;
  if (!Number.isInteger(minSitelinks) || minSitelinks < 0) {
    throw new Error("minSitelinks debe ser un entero no negativo.");
  }
  const maxResults = options.maxResults ?? Infinity;
  if (
    maxResults !== Infinity &&
    (!Number.isInteger(maxResults) || maxResults < 0)
  ) {
    throw new Error("maxResults debe ser un entero no negativo.");
  }

  const entity = options.entity || await resolveThemeEntity(theme, language);
  const instances = [];
  const seen = new Set();
  let offset = 0;

  while (instances.length < maxResults) {
    const limit = Math.min(RESULTS_PER_PAGE, maxResults - instances.length);
    const query = createThemeQuery(
      entity.id,
      language,
      offset,
      mode,
      minSitelinks,
      limit
    );
    const params = new URLSearchParams({ query, format: "json" });
    const data = await requestJson(`${SPARQL_URL}?${params}`);
    const bindings = data.results?.bindings;
    if (!Array.isArray(bindings)) throw new Error("Wikidata devolvió una respuesta SPARQL inválida.");

    for (const binding of bindings) {
      const label = String(binding.label?.value || "").trim();
      const key = label.toLocaleLowerCase(language);
      if (label && !seen.has(key)) {
        seen.add(key);
        instances.push(label);
      }
    }

    if (bindings.length < RESULTS_PER_PAGE) break;
    offset += RESULTS_PER_PAGE;
    await wait(250);
  }

  return instances;
}

module.exports = {
  getAllInstancesOfTheme,
  resolveThemeEntity,
};

if (require.main === module) {
  async function main() {
    try {
      // Uso: node wikidata.js "instrumento musical" subclases
      const theme = process.argv[2] || "color";
      const mode = process.argv[3] || "subclases";
      const entity = await resolveThemeEntity(theme);
      const instances = await getAllInstancesOfTheme(theme, { entity, mode });

      console.log(`Resultados (${mode}) de "${entity.label}" (${entity.id}):`);
      console.log(instances);
      console.log(`Total: ${instances.length}`);
    } catch (error) {
      console.error(error);
    }
  }

  main();
}