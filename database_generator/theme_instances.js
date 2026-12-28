const { getAllInstancesOfTheme } = require("./all_instances_of_theme");
const { hasProperThemeDefinition } = require("./proper_definition_checker");
const { getThematicFrequency } = require("./thematic_frequency");
const { sinonimos } = require("./theme_synonym");

function selectMostUsedInstances(scoredInstances, count) {
  if (!Array.isArray(scoredInstances)) {
    throw new Error("Las instancias evaluadas deben proporcionarse como una lista.");
  }
  if (!Number.isInteger(count) || count < 0) {
    throw new Error("La cantidad de instancias debe ser un entero no negativo.");
  }

  return [...scoredInstances]
    .sort((left, right) =>
      right.thematicFrequency - left.thematicFrequency ||
      left.word.localeCompare(right.word, "es")
    )
    .slice(0, count)
    .map((candidate) => candidate.word);
}

async function getMostUsedThemeInstances(theme, relatedWords, options = {}, getQuota) {
  const themeName = String(theme || "").trim();
  if (!themeName) throw new Error("Indica el nombre del tema.");
  if (!Array.isArray(relatedWords)) {
    throw new Error("Las palabras relacionadas deben proporcionarse como una lista.");
  }
  if (typeof getQuota !== "function") {
    throw new Error("Se requiere la función de cálculo de cuota temática.");
  }

  const count = options.instanceCount ?? 10;
  const candidateLimit = options.instanceCandidateLimit ?? 100;
  if (!Number.isInteger(count) || count < 0) {
    throw new Error("instanceCount debe ser un entero no negativo.");
  }
  if (!Number.isInteger(candidateLimit) || candidateLimit < 1) {
    throw new Error("instanceCandidateLimit debe ser un entero positivo.");
  }
  if (count === 0) return [];

  const candidates = await getAllInstancesOfTheme(themeName, {
    mode: options.instanceMode || "ambos",
    minSitelinks: options.minSitelinks,
    maxResults: candidateLimit,
  });
  const keywords = [themeName, ...relatedWords];
  const seen = new Set();
  const scored = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const word = String(candidates[index] || "").trim();
    const key = word.toLocaleLowerCase("es");
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const definition = await hasProperThemeDefinition(word, keywords);
    if (!definition.matchesTheme) continue;

    const quota = await getQuota(word, themeName, {
      numberOfUses: options.instanceScoringUses ?? options.numberOfUses,
      isProperNoun: options.isProperNoun,
      pauseBetweenPagesMs: options.pauseBetweenPagesMs,
      relatedWords,
      instances: [],
      silent: true,
    });
    const frequency = await getThematicFrequency(word, quota.quota);
    scored.push({
      word,
      thematicFrequency: frequency.thematicFrequency,
    });

    if (!options.silent && (index + 1) % 10 === 0) {
      console.log(`Evaluadas ${index + 1}/${candidates.length} candidatas.`);
    }
  }

  return selectMostUsedInstances(scored, count);
}

if (require.main === module) {
  async function main() {
    const [, , theme, ...argumentsRest] = process.argv;
    if (!theme) {
      throw new Error('Uso: node theme_instances.js "<tema>" [--related-words "palabra1,palabra2"]');
    }

    let relatedWords;
    for (let index = 0; index < argumentsRest.length; index += 1) {
      if (
        ["--related-words", "--synonyms"].includes(argumentsRest[index]) &&
        argumentsRest[index + 1] !== undefined
      ) {
        relatedWords = argumentsRest[++index]
          .split(",")
          .map((word) => word.trim())
          .filter(Boolean);
      } else {
        throw new Error('Uso: node theme_instances.js "<tema>" [--related-words "palabra1,palabra2"]');
      }
    }

    const related = relatedWords === undefined
      ? await sinonimos(theme)
      : relatedWords;
    const { getInThemeQuota } = require("./in_theme_quota");
    const instances = await getMostUsedThemeInstances(
      theme,
      related,
      {},
      getInThemeQuota
    );
    console.log(instances);
  }

  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  getMostUsedThemeInstances,
  selectMostUsedInstances,
};