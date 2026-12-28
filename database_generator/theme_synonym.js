#!/usr/bin/env node
// Sinónimos en español con WordNet (MCR, vía Open Multilingual Wordnet). Node 18+.
// La primera vez descarga el diccionario; después funciona sin internet.
// Uso:  node theme_synonym.js [tema]

const fs = require("fs");
const path = require("path");

const URL_DATOS =
  "https://raw.githubusercontent.com/omwn/omw-data/main/wns/mcr/wn-data-spa.tab";
const FICHERO = path.join(__dirname, "wn-data-spa.tab");

let indice; // promesa con el diccionario ya indexado

async function cargar() {
  if (!fs.existsSync(FICHERO)) {
    const res = await fetch(URL_DATOS);
    if (!res.ok) throw new Error(`HTTP ${res.status} al descargar el diccionario`);
    fs.writeFileSync(FICHERO, await res.text());
  }

  const grupos = new Map();   // id de significado -> palabras
  const palabras = new Map(); // palabra -> ids de sus significados

  for (const linea of fs.readFileSync(FICHERO, "utf8").split(/\r?\n/)) {
    const [id, tipo, lema] = linea.split("\t");
    if (!lema || !tipo.endsWith("lemma")) continue;
    const palabra = lema.replace(/_/g, " ").toLowerCase();

    if (!grupos.has(id)) grupos.set(id, []);
    grupos.get(id).push(palabra);
    if (!palabras.has(palabra)) palabras.set(palabra, []);
    palabras.get(palabra).push(id);
  }
  return { grupos, palabras };
}

async function sinonimos(palabra) {
  const base = palabra.trim().toLowerCase();
  indice ??= cargar();
  const { grupos, palabras } = await indice;

  const lista = new Set();
  for (const id of palabras.get(base) ?? []) {
    for (const p of grupos.get(id)) lista.add(p);
  }
  lista.delete(base);
  return [...lista];
}

module.exports = { sinonimos };

if (require.main === module) {
  async function main() {
    let theme = process.argv.slice(2).join(" ").trim();
    if (!theme) {
      const readline = require("node:readline/promises");
      const terminal = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        theme = (await terminal.question("Introduce el tema: ")).trim();
      } finally {
        terminal.close();
      }
    }
    if (!theme) throw new Error("El tema no puede estar vacío.");
    console.log(await sinonimos(theme));
  }

  main().catch((error) => {
    console.error("Error:", error.message);
    process.exitCode = 1;
  });
}