const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { countQuota, createOccurrenceKey, getInThemeQuota } = require("./in_theme_quota");
const {
  normalizeSynonyms,
  normalizeThematicScores,
  parseCommandLineArguments,
  saveRecords,
} = require("./generate_general_database");
const { definitionMatchesKeywords } = require("./proper_definition_checker");
const { getAllInstancesOfTheme, resolveThemeEntity } = require("./all_instances_of_theme");
const { selectMostUsedInstances } = require("./theme_instances");
const { getThematicFrequency } = require("./thematic_frequency");

test("definition checker matches keywords as complete normalized terms", () => {
  assert.equal(definitionMatchesKeywords("Cristal formado por sílice", ["cristal"]), true);
  assert.equal(definitionMatchesKeywords("Piedra de sílice", ["cristal"]), false);
});

test("definition checker validates anchor words against the full main definition", () => {
  assert.equal(
    definitionMatchesKeywords("adj\tDel color amarillo", ["color"]),
    true
  );
  assert.equal(
    definitionMatchesKeywords(
      "n\tResina vegetal fosilizada de color entre amarillo y anaranjado",
      ["color", "amarillo", "cromático"]
    ),
    true
  );
  assert.equal(
    definitionMatchesKeywords("n\tDeterminante posesivo de segunda persona", ["animal", "bestia"]),
    false
  );
});

test("quota counts contextual anchor matches and divides by analyzed uses", () => {
  const result = countQuota([
    [{ text: "un" }, { text: "río", highlighted: true }, { text: "afluente" }],
    [{ text: "un" }, { text: "río", highlighted: true }, { text: "caudal" }],
  ], "geografía", ["afluente"]);

  assert.deepEqual(result, { analyzedUses: 2, themeUses: 1, quota: 0.5 });
});

test("quota recognizes multi-word anchors wholly outside the target occurrence", () => {
  const result = countQuota([
    [
      { text: "gran" },
      { text: "corriente" },
      { text: "río", highlighted: true },
    ],
  ], "geografía", ["gran corriente", "an anchor phrase much longer than the context"]);

  assert.deepEqual(result, { analyzedUses: 1, themeUses: 1, quota: 1 });
});

test("repeated matches in one article and identical context have the same occurrence key", () => {
  const first = [
    { text: "el" },
    { text: "gato", highlighted: true },
    { text: "en" },
    { text: "el" },
    { text: "sombrero" },
  ];
  const repeated = [
    { text: "el" },
    { text: "gato", highlighted: false },
    { text: "en" },
    { text: "el" },
    { text: "sombrero" },
  ];

  assert.equal(createOccurrenceKey(705407, first), createOccurrenceKey(705407, repeated));
  assert.notEqual(createOccurrenceKey(705407, first), createOccurrenceKey(705408, repeated));
});

test("quota analyzes a matching snippet context only once per article", async () => {
  const originalFetch = global.fetch;
  const originalLog = console.log;
  const logs = [];
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      query: {
        search: [{
          title: "El gato en el sombrero",
          pageid: 705407,
          snippet:
            '<span class="searchmatch">gato</span> en el sombrero, el ' +
            '<span class="searchmatch">gato</span> es un libro infantil',
        }],
      },
    }),
  });
  console.log = (...args) => logs.push(args.join(" "));

  try {
    const result = await getInThemeQuota("gato", "animal", {
      numberOfUses: 10,
      relatedWords: [],
    });
    assert.equal(result.analyzedUses, 1);
    assert.equal(result.uniqueArticles, 1);
    assert.deepEqual(result.instances, []);
    assert.deepEqual(result.anchors, []);
    assert.match(logs.join("\n"), /RESULTADO: NO CONTIENE EL TEMA/);
  } finally {
    global.fetch = originalFetch;
    console.log = originalLog;
  }
});

test("quota logs Wikipedia 429 retries even when detailed logging is silent", async () => {
  const originalFetch = global.fetch;
  const originalWarn = console.warn;
  const warnings = [];
  let requests = 0;
  global.fetch = async () => {
    requests += 1;
    if (requests === 1) {
      return {
        ok: false,
        status: 429,
        headers: { get: () => "0.001" },
      };
    }
    return {
      ok: true,
      json: async () => ({ query: { search: [] } }),
    };
  };
  console.warn = (...args) => warnings.push(args.join(" "));

  try {
    const result = await getInThemeQuota("sus", "animales", {
      numberOfUses: 10,
      relatedWords: [],
      silent: true,
    });
    assert.equal(requests, 2);
    assert.equal(result.analyzedUses, 0);
    assert.match(warnings.join("\n"), /HTTP 429/);
  } finally {
    global.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test("capitalized match is ignored completely when the word is not a proper noun", async () => {
  const originalFetch = global.fetch;
  const originalLog = console.log;
  const logs = [];
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      query: {
        search: [{
          title: "Magenta",
          pageid: 42,
          snippet: '<span class="searchmatch">Magenta</span> es un color',
        }],
      },
    }),
  });
  console.log = (...args) => logs.push(args.join(" "));

  try {
    const result = await getInThemeQuota("magenta", "color", {
      numberOfUses: 10,
      relatedWords: [],
      isProperNoun: false,
    });
    assert.equal(result.analyzedUses, 0);
    assert.equal(result.themeUses, 0);
    assert.equal(result.quota, 0);
    assert.doesNotMatch(logs.join("\n"), /Coincidencia ignorada por mayúsculas|APARICIÓN/);
  } finally {
    global.fetch = originalFetch;
    console.log = originalLog;
  }
});

test("capitalized match is still accepted when the word is a proper noun", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      query: {
        search: [{
          title: "Magenta",
          pageid: 42,
          snippet: '<span class="searchmatch">Magenta</span> es un color',
        }],
      },
    }),
  });

  try {
    const result = await getInThemeQuota("magenta", "color", {
      numberOfUses: 10,
      relatedWords: [],
      isProperNoun: true,
      silent: true,
    });
    assert.equal(result.analyzedUses, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test("compiler uses a deduplicated list of user-provided synonyms", () => {
  assert.deepEqual(
    normalizeSynonyms("Animal", ["Animalia", " felinos ", "ANIMAL", "animalia"]),
    ["Animalia", "felinos"]
  );
  assert.throws(() => normalizeSynonyms("Animal", undefined), /lista/);
});

test("thematic scores include candidates regardless of anchor-definition matching", () => {
  const normalized = normalizeThematicScores([
    { theme: "colores", word: "rojo", definitionMatches: true, thematicFrequency: 0.75 },
    { theme: "colores", word: "azul", definitionMatches: true, thematicFrequency: 0.25 },
    { theme: "colores", word: "sus", definitionMatches: false, thematicFrequency: 0.5 },
  ]);
  assert.deepEqual(normalized, [
    { theme: "colores", word: "rojo", score: 0.5 },
    { theme: "colores", word: "azul", score: 1 / 6 },
    { theme: "colores", word: "sus", score: 1 / 3 },
  ]);
  assert.equal(normalized.reduce((sum, record) => sum + record.score, 0), 1);
});

test("max-instances limits saved candidates without filtering on anchor definitions", () => {
  assert.deepEqual(
    normalizeThematicScores([
      { theme: "colores", word: "rojo", definitionMatches: true, thematicFrequency: 0.2 },
      { theme: "colores", word: "sus", definitionMatches: false, thematicFrequency: 0.3 },
      { theme: "colores", word: "azul", definitionMatches: true, thematicFrequency: 0.5 },
    ], 2),
    [
      { theme: "colores", word: "rojo", score: 0.4 },
      { theme: "colores", word: "sus", score: 0.6 },
    ]
  );
});

test("zero thematic frequency normalizes to a zero score", () => {
  assert.deepEqual(
    normalizeThematicScores([
      { theme: "colores", word: "gris", definitionMatches: true, thematicFrequency: 0 },
    ]),
    [{ theme: "colores", word: "gris", score: 0 }]
  );
});

test("missing Google Ngrams results produce an explicit zero frequency", async () => {
  const originalFetch = global.fetch;
  const originalWarn = console.warn;
  const warnings = [];
  global.fetch = async () => ({
    ok: true,
    json: async () => [],
  });
  console.warn = (...args) => warnings.push(args.join(" "));

  try {
    const result = await getThematicFrequency("frase sin datos única", 0.5);
    assert.deepEqual(result, {
      absoluteFrequency: 0,
      quota: 0.5,
      thematicFrequency: 0,
    });
    assert.match(warnings.join("\n"), /Google Ngrams no tiene datos/);
  } finally {
    global.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test("CLI max-instances applies to any theme and is optional", () => {
  assert.deepEqual(
    parseCommandLineArguments(["colores", "--max-instances", "100"]),
    {
      theme: "colores",
      relatedWords: undefined,
      options: { maxInstances: 100 },
    }
  );
  assert.deepEqual(parseCommandLineArguments(["animales"]).options, {});
  assert.throws(
    () => parseCommandLineArguments(["colores", "--max-instances", "muchas"]),
    /max-instances/
  );
});

test("CLI accepts a non-negative Wikidata sitelink threshold", () => {
  assert.deepEqual(
    parseCommandLineArguments(["colores", "--min-sitelinks", "0"]),
    {
      theme: "colores",
      relatedWords: undefined,
      options: { minSitelinks: 0 },
    }
  );
  assert.throws(
    () => parseCommandLineArguments(["colores", "--min-sitelinks", "-1"]),
    /min-sitelinks/
  );
});

test("quota combines related words and ranked instances as separate anchors", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      query: {
        search: [{
          title: "Río y afluente",
          pageid: 42,
          snippet:
            '<span class="searchmatch">río</span> afluente y corriente fluvial',
        }],
      },
    }),
  });

  try {
    const result = await getInThemeQuota("río", "geografía", {
      numberOfUses: 10,
      relatedWords: ["afluente"],
      instances: ["corriente"],
      silent: true,
    });
    assert.deepEqual(result.relatedWords, ["afluente"]);
    assert.deepEqual(result.instances, ["corriente"]);
    assert.deepEqual(result.anchors, ["afluente", "corriente"]);
    assert.equal(result.themeUses, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test("instance after the target counts even when the snippet has another target match", async () => {
  const originalFetch = global.fetch;
  const originalLog = console.log;
  const logs = [];
  console.log = (...args) => logs.push(args.join(" "));
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      query: {
        search: [{
          title: "Modelo de color",
          pageid: 11090101,
          snippet:
            'sólo cian <span class="searchmatch">magenta</span> amarillo y negro, ' +
            '<span class="searchmatch">magenta</span> claro',
        }],
      },
    }),
  });

  try {
    const result = await getInThemeQuota("magenta", "color", {
      numberOfUses: 10,
      relatedWords: [],
      instances: ["amarillo"],
    });
    assert.equal(result.analyzedUses, 1);
    assert.equal(result.themeUses, 1);
    assert.equal(result.quota, 1);
    assert.doesNotMatch(logs.join("\n"), /APARICIÓN|RESULTADO: NO CONTIENE EL TEMA/);
  } finally {
    global.fetch = originalFetch;
    console.log = originalLog;
  }
});

test("all-instances query returns only the requested candidate chunk", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const query = new URL(url).searchParams.get("query");
    assert.match(query, /LIMIT 2/);
    return {
      ok: true,
      json: async () => ({
        results: {
          bindings: [
            { label: { value: "candidata uno" } },
            { label: { value: "candidata dos" } },
          ],
        },
      }),
    };
  };

  try {
    const candidates = await getAllInstancesOfTheme("tema", {
      entity: { id: "Q1", label: "tema" },
      maxResults: 2,
    });
    assert.deepEqual(candidates, ["candidata uno", "candidata dos"]);
  } finally {
    global.fetch = originalFetch;
  }
});

test("most-used instance selector ranks by thematic frequency", () => {
  assert.deepEqual(
    selectMostUsedInstances([
      { word: "baja", thematicFrequency: 0.1 },
      { word: "alta", thematicFrequency: 0.9 },
      { word: "media", thematicFrequency: 0.4 },
    ], 2),
    ["alta", "media"]
  );
});

test("theme resolver prefers the broad concept over a homonymous publication or media item", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const search = new URL(url).searchParams.get("search");
    const results = search === "animal"
      ? [
        {
          id: "Q729",
          label: "Animalia",
          description: "grupo de organismos eucariotas",
          match: { type: "alias", text: "animales" },
        },
        { id: "Q2757752", label: "Animal", description: "revista científica" },
        { id: "Q547234", label: "Animal", description: "álbum debut" },
      ]
      : search === "colores"
        ? [{ id: "Q37547998", label: "Colores", description: "tema musical" }]
      : [
        { id: "Q22006653", label: "color", description: "filmado en color" },
        { id: "Q1075", label: "color", description: "impresión producida por un tono de luz" },
      ];
    return { ok: true, json: async () => ({ search: results }) };
  };

  try {
    const animal = await resolveThemeEntity("animal");
    const color = await resolveThemeEntity("color");
    const colors = await resolveThemeEntity("colores");
    assert.equal(animal.id, "Q729");
    assert.equal(color.id, "Q1075");
    assert.equal(colors.id, "Q1075");
  } finally {
    global.fetch = originalFetch;
  }
});

test("database writer stores instances by topic and supports category relationships", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "chispas-general-db-"));
  const database = path.join(directory, "test.sqlite3");
  try {
    const python = process.platform === "win32" ? "python" : "python3";
    const execFileAsync = require("node:util").promisify(require("node:child_process").execFile);
    await execFileAsync(python, [
      "-c",
      "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('CREATE TABLE themes (name TEXT PRIMARY KEY, visitas_mensuales INTEGER)'); c.execute('INSERT INTO themes VALUES (?,?)', ('Gato', 12)); c.commit()",
      database,
    ]);
    await saveRecords([
      { theme: "colores", word: "azul", score: 0.75 },
      { theme: "colores", word: "negro", score: 0.25 },
    ], database);

    const { stdout } = await execFileAsync(
      python,
      ["-c", [
        "import sqlite3,sys",
        "c=sqlite3.connect(sys.argv[1])",
        "c.execute('PRAGMA foreign_keys=ON')",
        "topic_id=c.execute('SELECT id FROM topics WHERE name=?', ('colores',)).fetchone()[0]",
        "instance_id=c.execute('SELECT id FROM instances WHERE topic_id=? AND name=?', (topic_id,'azul')).fetchone()[0]",
        "c.executemany('INSERT INTO categories(topic_id,name) VALUES (?,?)', [(topic_id,'tonos azules'),(topic_id,'colores claros')])",
        "category_ids=[row[0] for row in c.execute('SELECT id FROM categories WHERE topic_id=? ORDER BY name', (topic_id,))]",
        "c.execute('INSERT INTO category_relations(topic_id,child_category_id,parent_category_id) VALUES (?,?,?)', (topic_id,category_ids[1],category_ids[0]))",
        "c.executemany('INSERT INTO instance_categories(topic_id,instance_id,category_id) VALUES (?,?,?)', [(topic_id,instance_id,category_id) for category_id in category_ids])",
        "c.commit()",
        "print(c.execute('SELECT t.name,i.name,i.score FROM topics t JOIN instances i ON i.topic_id=t.id').fetchone())",
        "print(tuple(row[1] for row in c.execute('PRAGMA table_info(instances)')))",
        "print(c.execute('SELECT COUNT(*) FROM instance_categories WHERE instance_id=?', (instance_id,)).fetchone()[0])",
        "print(c.execute('SELECT COUNT(*) FROM category_relations').fetchone()[0])",
        "print(c.execute('SELECT name,visitas_mensuales FROM themes').fetchone())",
      ].join("; ") + ";",
      database],
      { encoding: "utf8" },
    );
    assert.match(stdout, /colores.*azul.*0\.75/);
    assert.match(stdout, /'id', 'topic_id', 'name', 'score'/);
    assert.match(stdout, /2\n1\n\('Gato', 12\)/);

    await saveRecords([
      { theme: "colores", word: "azul", score: 0.5 },
      { theme: "colores", word: "verde", score: 0.5 },
    ], database);
    const refreshed = await execFileAsync(python, [
      "-c",
      [
        "import sqlite3,sys",
        "c=sqlite3.connect(sys.argv[1])",
        "topic_id=c.execute('SELECT id FROM topics WHERE name=?', ('colores',)).fetchone()[0]",
        "print(c.execute('SELECT COUNT(*) FROM instances WHERE topic_id=?', (topic_id,)).fetchone()[0])",
        "print('\\n'.join(row[0] for row in c.execute('SELECT name FROM instances WHERE topic_id=? ORDER BY name', (topic_id,))))",
        "print(c.execute('SELECT COUNT(*) FROM instance_categories WHERE topic_id=?', (topic_id,)).fetchone()[0])",
      ].join("; ") + ";",
      database,
    ], { encoding: "utf8" });
    assert.match(refreshed.stdout, /2\nazul\nverde\n2/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
