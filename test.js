const readline = require("readline");
const { execFileSync } = require("child_process");

const DB_PATH = "conceptnet-data/conceptnet_normalized.db";

function normalize(text) {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replaceAll(" ", "_");
}

function escapeSql(text) {
  return text.replaceAll("'", "''");
}

function isTrabajo(word) {
  const term = escapeSql(normalize(word));
  const sql = `
    WITH RECURSIVE categorias(node_pk, node_url, profundidad) AS (
      SELECT node_pk, node_url, 0
      FROM node_norm
      WHERE node_url IN (
        'http://conceptnet.io/c/es/${term}',
        'http://conceptnet.io/c/es/${term}/n',
        'http://conceptnet.io/c/es/${term}/a'
      )

      UNION

      SELECT padre.node_pk, padre.node_url, categorias.profundidad + 1
      FROM categorias
      JOIN edge_norm e ON e.start_fk = categorias.node_pk
      JOIN rel_norm r ON r.rel_pk = e.rel_fk
      JOIN node_norm padre ON padre.node_pk = e.end_fk
      WHERE r.rel_url = 'http://conceptnet.io/r/IsA'
        AND categorias.profundidad < 10
    )
    SELECT EXISTS (
      SELECT 1
      FROM categorias
      WHERE node_url IN (
        'http://conceptnet.io/c/es/worker',
        'http://conceptnet.io/c/es/worker/n',
        'http://conceptnet.io/c/es/worker/a'
      )
    );
  `;

  const output = execFileSync("sqlite3", [DB_PATH, sql], {
    encoding: "utf8",
  }).trim();

  return output === "1";
}

const input = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

input.question("Introduce una palabra: ", (word) => {
  input.close();

  if (!word.trim()) {
    console.log("Debes introducir una palabra.");
    return;
  }

  try {
    const result = isTrabajo(word);
    console.log(result
      ? `Sí: "${word.trim()}" pertenece a trabajo.`
      : `No: "${word.trim()}" no pertenece a trabajo.`);
  } catch (error) {
    console.error(`Error al consultar ConceptNet: ${error.message}`);
  }
});
