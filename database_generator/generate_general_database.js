const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const { getAllInstancesOfTheme, resolveThemeEntity } = require("./all_instances_of_theme");
const { getInThemeQuota } = require("./in_theme_quota");
const { hasProperThemeDefinition } = require("./proper_definition_checker");
const { getThematicFrequency } = require("./thematic_frequency");
const { sinonimos } = require("./theme_synonym");

const execFileAsync = promisify(execFile);
const PYTHON = process.platform === "win32" ? "python" : "python3";
const DATABASE_PATH = path.join(__dirname, "themes.sqlite3");
const CONCURRENCY = 3;
const USAGE = 'Uso: node generate_general_database.js "<tema>" [--related-words "palabra1,palabra2"] [--instances "instancia1,instancia2"] [--uses n] [--min-sitelinks n] [--max-instances n]';

function normalizeSynonyms(theme, synonyms) {
  if (!Array.isArray(synonyms)) {
    throw new Error("Los sinónimos deben proporcionarse como una lista.");
  }

  const normalize = (text) => String(text)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("es")
    .trim()
    .replace(/\s+/g, " ");
  const seen = new Set([normalize(theme)]);
  const result = [];

  for (const synonym of synonyms) {
    if (typeof synonym !== "string") {
      throw new Error("Cada sinónimo debe ser texto.");
    }
    const value = synonym.trim().replace(/\s+/g, " ");
    if (!value) throw new Error("La lista no puede contener sinónimos vacíos.");
    const key = normalize(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function normalizeThematicScores(records, maxInstances) {
  if (!Array.isArray(records)) throw new Error("Los resultados deben proporcionarse como una lista.");
  if (
    maxInstances !== undefined &&
    (!Number.isInteger(maxInstances) || maxInstances < 0)
  ) {
    throw new Error("maxInstances debe ser un entero no negativo.");
  }
  const scoredRecords = maxInstances === undefined
    ? records
    : records.slice(0, maxInstances);
  const total = scoredRecords.reduce((sum, record) => {
    const score = record.thematicFrequency;
    if (typeof score !== "number" || !Number.isFinite(score) || score < 0) {
      throw new Error(`La frecuencia temática de "${record.word}" no es válida.`);
    }
    return sum + score;
  }, 0);

  if (!Number.isFinite(total)) throw new Error("La suma de frecuencias temáticas no es válida.");

  return scoredRecords.map((record) => ({
    theme: record.theme,
    word: record.word,
    score: total > 0 ? record.thematicFrequency / total : 0,
  }));
}

async function saveRecords(records, databasePath = DATABASE_PATH, topicName = records[0]?.theme) {
  const script = [
    "import json, os, sqlite3",
    'database = os.environ["DATABASE_PATH"]',
    'records = json.loads(os.environ["RECORDS_JSON"])',
    "with sqlite3.connect(database) as connection:",
    "    connection.execute('PRAGMA foreign_keys = ON')",
    "    connection.execute('''CREATE TABLE IF NOT EXISTS topics (",
    "        id INTEGER PRIMARY KEY,",
    "        name TEXT NOT NULL UNIQUE",
    "    )''')",
    "    connection.execute('''CREATE TABLE IF NOT EXISTS instances (",
    "        id INTEGER PRIMARY KEY,",
    "        topic_id INTEGER NOT NULL REFERENCES topics(id),",
    "        name TEXT NOT NULL,",
    "        score REAL NOT NULL,",
    "        UNIQUE (topic_id, name),",
    "        UNIQUE (topic_id, id)",
    "    )''')",
    "    connection.execute('''CREATE TABLE IF NOT EXISTS categories (",
    "        id INTEGER PRIMARY KEY,",
    "        topic_id INTEGER NOT NULL REFERENCES topics(id),",
    "        name TEXT NOT NULL,",
    "        UNIQUE (topic_id, name),",
    "        UNIQUE (topic_id, id)",
    "    )''')",
    "    connection.execute('''CREATE TABLE IF NOT EXISTS category_relations (",
    "        topic_id INTEGER NOT NULL,",
    "        child_category_id INTEGER NOT NULL,",
    "        parent_category_id INTEGER NOT NULL,",
    "        PRIMARY KEY (topic_id, child_category_id, parent_category_id),",
    "        CHECK (child_category_id != parent_category_id),",
    "        FOREIGN KEY (topic_id, child_category_id) REFERENCES categories(topic_id, id),",
    "        FOREIGN KEY (topic_id, parent_category_id) REFERENCES categories(topic_id, id)",
    "    )''')",
    "    connection.execute('''CREATE TABLE IF NOT EXISTS instance_categories (",
    "        topic_id INTEGER NOT NULL,",
    "        instance_id INTEGER NOT NULL,",
    "        category_id INTEGER NOT NULL,",
    "        PRIMARY KEY (topic_id, instance_id, category_id),",
    "        FOREIGN KEY (topic_id, instance_id) REFERENCES instances(topic_id, id),",
    "        FOREIGN KEY (topic_id, category_id) REFERENCES categories(topic_id, id)",
    "    )''')",
    "    topics = {record['theme'] for record in records}",
    "    if os.environ.get('TOPIC_NAME'):",
    "        topics.add(os.environ['TOPIC_NAME'])",
    "    for topic in topics:",
    "        connection.execute('INSERT INTO topics (name) VALUES (?) ON CONFLICT(name) DO NOTHING', (topic,))",
    "    topic_ids = {name: connection.execute('SELECT id FROM topics WHERE name = ?', (name,)).fetchone()[0] for name in topics}",
    "    for topic in topics:",
    "        topic_id = topic_ids[topic]",
    "        previous_categories = connection.execute('''SELECT instances.name, instance_categories.category_id",
    "        FROM instances JOIN instance_categories ON instance_categories.instance_id = instances.id",
    "        WHERE instances.topic_id = ? AND instance_categories.topic_id = ?''',",
    "        (topic_id, topic_id)).fetchall()",
    "        connection.execute('DELETE FROM instance_categories WHERE topic_id = ?', (topic_id,))",
    "        connection.execute('DELETE FROM instances WHERE topic_id = ?', (topic_id,))",
    "        topic_records = [record for record in records if record['theme'] == topic]",
    "        connection.executemany('INSERT INTO instances (topic_id, name, score) VALUES (?, ?, ?)', [(",
    "            topic_id, record['word'], record['score']",
    "        ) for record in topic_records])",
    "        instance_ids = {name: instance_id for instance_id, name in connection.execute(",
    "            'SELECT id, name FROM instances WHERE topic_id = ?', (topic_id,))}",
    "        connection.executemany('INSERT INTO instance_categories (topic_id, instance_id, category_id) VALUES (?, ?, ?)', [(",
    "            topic_id, instance_ids[name], category_id",
    "        ) for name, category_id in previous_categories if name in instance_ids])",
  ].join("\n");

  try {
    await execFileAsync(PYTHON, ["-c", script], {
      env: {
        ...process.env,
        DATABASE_PATH: databasePath,
        RECORDS_JSON: JSON.stringify(records),
        TOPIC_NAME: topicName || "",
        PYTHONIOENCODING: "utf-8",
        PYTHONDONTWRITEBYTECODE: "1",
      },
      maxBuffer: 20 * 1024 * 1024,
      encoding: "utf8",
    });
  } catch (error) {
    const detail = error.stderr ? String(error.stderr).trim() : error.message;
    throw new Error(`No se pudieron guardar los resultados en ${DATABASE_PATH}: ${detail}`, {
      cause: error,
    });
  }
}

async function generateDatabaseForTheme(theme, providedRelatedWords, options = {}) {
  const themeName = String(theme || "").trim();
  if (!themeName) throw new Error("Indica el nombre del tema.");

  console.log(`[1/6] Preparando palabras relacionadas para "${themeName}"...`);
  const relatedWords = providedRelatedWords === undefined
    ? normalizeSynonyms(themeName, await sinonimos(themeName))
    : normalizeSynonyms(themeName, providedRelatedWords);
  const keywords = [themeName, ...relatedWords];
  console.log(
    `Palabras relacionadas obtenidas de ${providedRelatedWords === undefined ? "WordNet" : "los argumentos"}.`
  );
  console.log(`Palabras relacionadas (${relatedWords.length}): ${relatedWords.join(", ") || "(ninguna)"}`);

  console.log(`[2/6] Resolviendo "${themeName}" en Wikidata...`);
  const entity = await resolveThemeEntity(themeName);
  console.log(`Tema resuelto: ${entity.label} (${entity.id}).`);

  const mode = options.instanceMode || "ambos";
  const minSitelinks = options.minSitelinks ?? 5;
  const databaseLimitDescription = options.maxInstances === undefined
    ? "sin límite"
    : String(options.maxInstances);
  console.log(
    `[3/6] Obteniendo instancias de Wikidata ` +
    `(modo=${mode}, sitelinks mínimos=${minSitelinks}); ` +
    `se consultarán todas las candidatas y el límite de ${databaseLimitDescription} ` +
    "determina cuántas se puntúan y guardan."
  );
  const words = await getAllInstancesOfTheme(themeName, {
    entity,
    mode,
    minSitelinks,
  });
  console.log(`Wikidata devolvió ${words.length} candidatas para evaluar.`);
  if (words.length === 0) {
    console.warn(
      `No hay instancias para procesar. Comprueba el tema resuelto, el modo "${mode}" ` +
      "y el límite de sitelinks de Wikidata."
    );
  }

  const providedInstances = options.instances === undefined ? [] : options.instances;
  if (!Array.isArray(providedInstances)) {
    throw new Error("Las instancias proporcionadas deben ser una lista.");
  }
  console.log(`[4/6] Verificando definiciones para seleccionar anclas (${words.length} candidatas)...`);
  const possibleAnchors = normalizeSynonyms(themeName, [
    ...words,
    ...providedInstances,
  ]);
  const anchorResults = new Array(possibleAnchors.length);
  let nextAnchorIndex = 0;

  async function anchorWorker() {
    while (nextAnchorIndex < possibleAnchors.length) {
      const index = nextAnchorIndex++;
      const word = possibleAnchors[index];
      console.log(
        `[4/6] [${index + 1}/${possibleAnchors.length}] Comprobando si "${word}" puede usarse como ancla...`
      );
      const definition = await hasProperThemeDefinition(word, keywords);
      anchorResults[index] = definition.matchesTheme ? word : null;
      if (definition.matchesTheme) {
        console.log(`[4/6] Ancla válida: "${word}".`);
      }
    }
  }

  const anchorWorkerCount = Math.min(CONCURRENCY, possibleAnchors.length);
  await Promise.all(Array.from({ length: anchorWorkerCount }, () => anchorWorker()));
  const validInstanceAnchors = anchorResults.filter(Boolean);
  console.log(
    `Anclas de instancias verificadas (${validInstanceAnchors.length}): ` +
    `${validInstanceAnchors.join(", ") || "(ninguna)"}`
  );

  const wordsToScore = options.maxInstances === undefined
    ? words
    : words.slice(0, options.maxInstances);
  const records = new Array(wordsToScore.length);
  let nextIndex = 0;
  console.log(
    `[5/6] Calculando cuota y frecuencia para ${wordsToScore.length} instancias que se guardarán...`
  );

  async function worker() {
    while (nextIndex < wordsToScore.length) {
      const index = nextIndex++;
      const word = wordsToScore[index];
      const record = {
        theme: themeName,
        word,
      };

      console.log(
        `[5/6] [${index + 1}/${wordsToScore.length}] Calculando cuota de "${word}"...`
      );
      const quota = await getInThemeQuota(word, themeName, {
        ...options,
        relatedWords,
        instances: validInstanceAnchors,
        silent: true,
      });
      console.log(
        `[5/6] [${index + 1}/${wordsToScore.length}] Cuota: ${quota.themeUses}/${quota.analyzedUses} ` +
        `(${quota.quota}). Calculando frecuencia absoluta...`
      );
      const frequency = await getThematicFrequency(word, quota.quota);
      Object.assign(record, {
        absoluteFrequency: frequency.absoluteFrequency,
        quota: quota.quota,
        thematicFrequency: frequency.thematicFrequency,
        analyzedUses: quota.analyzedUses,
        themeUses: quota.themeUses,
      });
      console.log(
        `[5/6] [${index + 1}/${wordsToScore.length}] Frecuencia absoluta: ` +
        `${frequency.absoluteFrequency}; frecuencia temática: ${frequency.thematicFrequency}.`
      );
      records[index] = record;
    }
  }

  const workerCount = Math.min(CONCURRENCY, wordsToScore.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  console.log(`[6/6] Normalizando las puntuaciones de ${themeName}...`);
  const totalThematicFrequency = records
    .slice(0, options.maxInstances)
    .reduce((sum, record) => sum + record.thematicFrequency, 0);
  const normalizedRecords = normalizeThematicScores(records, options.maxInstances);
  console.log(
    `Suma de frecuencias temáticas: ${totalThematicFrequency}. ` +
    `${normalizedRecords.length} puntuaciones normalizadas.`
  );
  if (
    options.maxInstances !== undefined &&
    normalizedRecords.length < options.maxInstances
  ) {
    console.warn(
      `Solo se encontraron ${normalizedRecords.length} instancias; ` +
      `se solicitaron ${options.maxInstances}.`
    );
  }
  console.log(`Guardando resultados en ${DATABASE_PATH}...`);
  if (normalizedRecords.length > 0) {
    await saveRecords(normalizedRecords, DATABASE_PATH, themeName);
  } else {
    console.warn("No hay resultados que guardar; la base de datos no se modificó.");
  }
  console.log(`Guardado completado: ${normalizedRecords.length} puntuaciones.`);
  return {
    theme: themeName,
    instances: words.length,
    candidatesScored: wordsToScore.length,
    anchorsChecked: possibleAnchors.length,
    validAnchors: validInstanceAnchors.length,
    scores: normalizedRecords.length,
    databasePath: DATABASE_PATH,
  };
}

function parseCommandLineArguments(argumentsList) {
  const [theme, ...argumentsRest] = argumentsList;
  if (!theme) throw new Error(USAGE);

  const options = {};
  let relatedWords;
  for (let index = 0; index < argumentsRest.length; index += 1) {
    if (
      ["--related-words", "--synonyms"].includes(argumentsRest[index]) &&
      argumentsRest[index + 1] !== undefined
    ) {
      relatedWords = argumentsRest[++index]
        .split(",")
        .map((term) => term.trim())
        .filter(Boolean);
    } else if (argumentsRest[index] === "--instances" && argumentsRest[index + 1] !== undefined) {
      options.instances = argumentsRest[++index]
        .split(",")
        .map((term) => term.trim())
        .filter(Boolean);
    } else if (argumentsRest[index] === "--uses" && argumentsRest[index + 1]) {
      options.numberOfUses = Number(argumentsRest[++index]);
    } else if (
      argumentsRest[index] === "--min-sitelinks" &&
      argumentsRest[index + 1] !== undefined
    ) {
      const minSitelinks = Number(argumentsRest[++index]);
      if (!Number.isInteger(minSitelinks) || minSitelinks < 0) {
        throw new Error("--min-sitelinks debe ser un entero no negativo.");
      }
      options.minSitelinks = minSitelinks;
    } else if (
      argumentsRest[index] === "--max-instances" &&
      argumentsRest[index + 1] !== undefined
    ) {
      const maxInstances = Number(argumentsRest[++index]);
      if (!Number.isInteger(maxInstances) || maxInstances < 0) {
        throw new Error("--max-instances debe ser un entero no negativo.");
      }
      options.maxInstances = maxInstances;
    } else {
      throw new Error(USAGE);
    }
  }

  return { theme, relatedWords, options };
}

async function main() {
  const { theme, relatedWords, options } = parseCommandLineArguments(process.argv.slice(2));
  return generateDatabaseForTheme(theme, relatedWords, options);
}

if (require.main === module) {
  main()
    .then((result) => {
      console.log(
        `Base genérica lista: ${result.scores} puntuaciones guardadas; ` +
        `${result.candidatesScored}/${result.instances} candidatas puntuadas; ` +
        `${result.anchorsChecked} posibles anclas verificadas; ` +
        result.databasePath
      );
    })
    .catch((error) => {
      console.error(`No se pudo generar la base: ${error.message}`);
      process.exitCode = 1;
    });
}

module.exports = {
  generateDatabaseForTheme,
  normalizeSynonyms,
  normalizeThematicScores,
  parseCommandLineArguments,
  saveRecords,
};
