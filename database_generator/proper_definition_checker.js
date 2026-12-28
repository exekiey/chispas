const API_URL = "https://api.datamuse.com/words";

function normalize(text) {
  return String(text)
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("es")
    .trim();
}

async function getMainDefinition(word) {
  const term = String(word || "").trim();
  if (!term) throw new Error("La palabra es obligatoria.");

  const params = new URLSearchParams({ v: "es", md: "dp", sp: term });
  const response = await fetch(`${API_URL}?${params}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Datamuse respondió HTTP ${response.status}.`);

  const data = await response.json();
  const exact = data.find((item) => normalize(item.word) === normalize(term));
  const definitions = exact?.defs || [];
  const definition = definitions
    .map((entry) => String(entry).replace(/^[a-z]+:\s*/i, "").trim())
    .find(Boolean);
  return definition || "";
}

function definitionMatchesKeywords(definition, keywords) {
  const normalizedDefinition = normalize(definition);
  return keywords.some((keyword) => {
    const normalizedKeyword = normalize(keyword);
    if (!normalizedKeyword) return false;
    const escaped = normalizedKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      `(^|[^\\p{L}\\p{N}])${escaped}[\\p{L}\\p{N}]*($|[^\\p{L}\\p{N}])`,
      "u"
    ).test(normalizedDefinition);
  });
}

async function hasProperThemeDefinition(word, keywords) {
  if (!Array.isArray(keywords)) throw new Error("Las palabras clave deben ser una lista.");
  const definition = await getMainDefinition(word);
  return {
    word,
    definition,
    matchesTheme: definitionMatchesKeywords(definition, keywords),
  };
}

module.exports = {
  definitionMatchesKeywords,
  getMainDefinition,
  hasProperThemeDefinition,
};

if (require.main === module) {
  async function main() {
    try {
      const result = await hasProperThemeDefinition("llama", [
        "animal"
      ]);

      console.log("RESULTADO:");
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error("ERROR:", error);
      process.exitCode = 1;
    }
  }

  main();
}