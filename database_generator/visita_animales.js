import { execFileSync } from "node:child_process";
import dns from "node:dns";
import net from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";

dns.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamilyAttemptTimeout?.(5000);

const DATABASE_PATH = fileURLToPath(new URL("./themes.sqlite3", import.meta.url));
const PAGE_TITLE = "Wikiproyecto:Animales/Lista";
const API_URL = "https://es.wikipedia.org/w/api.php";
const USER_AGENT = "Chispas/1.0 (uso educativo)";
const CONCURRENCIA = 5;
const TAMANO_LOTE = 50;
const ES_SIMULACION = process.argv.includes("--dry-run");
const ES_REANUDACION = process.argv.includes("--resume");

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

function sqlTexto(texto) {
  return `'${texto.replaceAll("'", "''")}'`;
}

function ejecutarSql(sql) {
  execFileSync("sqlite3", [DATABASE_PATH], { input: sql, encoding: "utf8" });
}

function consultarSql(sql) {
  return execFileSync("sqlite3", ["-noheader", "-separator", "\t", DATABASE_PATH, sql], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
}

async function pedir(url, intentos = 6) {
  for (let intento = 0; intento < intentos; intento++) {
    let respuesta;
    try {
      respuesta = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      if (intento === intentos - 1) throw error;
      await esperar(1000 * (intento + 1));
      continue;
    }

    if (respuesta.status === 404) return null;
    if (respuesta.status === 429 || respuesta.status >= 500) {
      if (intento === intentos - 1) {
        throw new Error(`HTTP ${respuesta.status}: ${url}`);
      }
      const retryAfter = Number(respuesta.headers.get("Retry-After"));
      await esperar(Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : 1000 * (intento + 1));
      continue;
    }
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}: ${url}`);
    return respuesta.json();
  }
  return null;
}

function limpiarNombre(texto) {
  return texto
    .replace(/'{2,5}/g, "")
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s([,:;]+$/, "");
}

function analizarWikitexto(wikitexto) {
  const entradas = [];
  const vistas = new Set();

  for (const linea of wikitexto.split("\n")) {
    const coincidencia = linea.match(/^\*+\s*(.*?)\s*$/);
    if (!coincidencia) continue;

    const texto = coincidencia[1];
    const enlace = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(texto);
    const prefijo = enlace ? texto.slice(0, enlace.index) : "";
    const nombre = limpiarNombre(prefijo || (enlace ? enlace[2] || enlace[1] : texto));
    if (!nombre) continue;

    const clave = nombre.toLocaleLowerCase("es");
    if (vistas.has(clave)) continue;
    vistas.add(clave);

    const titulo = prefijo
      ? nombre
      : (enlace?.[1] || nombre).split("#", 1)[0].replaceAll("_", " ").trim();
    entradas.push({ nombre, titulo });
  }

  return entradas;
}

async function descargarEntradas() {
  const params = new URLSearchParams({
    action: "parse",
    page: PAGE_TITLE,
    prop: "wikitext",
    format: "json",
  });
  const data = await pedir(`${API_URL}?${params}`);
  const wikitexto = data?.parse?.wikitext?.["*"];
  if (!wikitexto) throw new Error(`No se pudo leer la página ${PAGE_TITLE}`);

  const entradas = analizarWikitexto(wikitexto);
  if (!entradas.length) throw new Error(`No se encontraron nombres en ${PAGE_TITLE}`);
  return entradas;
}

function crearBase(entradas) {
  const values = entradas
    .map(({ nombre }) => `(${sqlTexto(nombre)}, NULL)`)
    .join(",\n");
  ejecutarSql(`
    PRAGMA journal_mode = WAL;
    BEGIN IMMEDIATE;
    DROP TABLE IF EXISTS themes;
    DROP TABLE IF EXISTS animales;
    CREATE TABLE themes (
      name TEXT PRIMARY KEY COLLATE NOCASE,
      visitas_mensuales INTEGER
    );
    CREATE TABLE IF NOT EXISTS theme_checks (
      theme TEXT NOT NULL,
      animals TEXT NOT NULL,
      belongs INTEGER NOT NULL,
      PRIMARY KEY (theme, animals)
    );
    DELETE FROM theme_checks WHERE lower(theme) IN ('animal', 'animales');
    INSERT INTO themes (name, visitas_mensuales) VALUES
      ${values};
    COMMIT;
  `);
}

function cargarNombres(pendientes = false) {
  const filtro = pendientes ? "WHERE visitas_mensuales IS NULL" : "";
  return consultarSql(`SELECT name FROM themes ${filtro} ORDER BY rowid`);
}

function guardarVisitas(actualizaciones) {
  if (!actualizaciones.length) return;
  const instrucciones = actualizaciones.map(({ nombre, visitas }) =>
    `UPDATE themes SET visitas_mensuales = ${visitas} WHERE name = ${sqlTexto(nombre)};`
  );
  ejecutarSql(`BEGIN IMMEDIATE;\n${instrucciones.join("\n")}\nCOMMIT;`);
}

const fechaClave = (fecha) =>
  `${fecha.getUTCFullYear()}${String(fecha.getUTCMonth() + 1).padStart(2, "0")}`;

function periodoVisitas() {
  const hoy = new Date();
  const mesActual = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1));
  const primerMes = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 12, 1));
  const ultimoDiaAnterior = new Date(mesActual.getTime() - 86400000);
  const inicio = `${fechaClave(primerMes)}0100`;
  const fin = `${fechaClave(ultimoDiaAnterior)}${String(ultimoDiaAnterior.getUTCDate()).padStart(2, "0")}00`;
  return { inicio, fin };
}

async function resolverTitulos(titulos) {
  const resueltos = new Map();
  const renombrados = new Map();

  for (let inicio = 0; inicio < titulos.length; inicio += TAMANO_LOTE) {
    const lote = titulos.slice(inicio, inicio + TAMANO_LOTE);
    const params = new URLSearchParams({
      action: "query",
      titles: lote.join("|"),
      redirects: "1",
      prop: "pageprops",
      ppprop: "disambiguation",
      format: "json",
      formatversion: "2",
    });
    const data = await pedir(`${API_URL}?${params}`);
    const query = data?.query;
    if (!query) throw new Error("Wikipedia no devolvió resultados al resolver títulos");

    for (const normalizado of query.normalized || []) {
      renombrados.set(normalizado.from, normalizado.to);
    }
    for (const redireccion of query.redirects || []) {
      renombrados.set(redireccion.from, redireccion.to);
    }

    const paginas = new Map((query.pages || []).map((pagina) => [pagina.title, pagina]));
    for (const original of lote) {
      let actual = renombrados.get(original) || original;
      const visitados = new Set();
      while (renombrados.has(actual) && !visitados.has(actual)) {
        visitados.add(actual);
        actual = renombrados.get(actual);
      }
      const pagina = paginas.get(actual);
      resueltos.set(original, !pagina || pagina.missing || pagina.pageprops?.disambiguation
        ? null
        : pagina.title);
    }
  }

  return resueltos;
}

function tituloDeArticulo(titulo) {
  return encodeURIComponent(titulo.replaceAll(" ", "_"));
}

async function visitasMensuales(titulo, periodo) {
  const articulo = tituloDeArticulo(titulo);
  const url =
    "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/" +
    `es.wikipedia/all-access/user/${articulo}/monthly/${periodo.inicio}/${periodo.fin}`;
  const data = await pedir(url);
  if (!data?.items?.length) return 0;
  const total = data.items.reduce((suma, mes) => suma + mes.views, 0);
  return Math.round(total / data.items.length);
}

async function main() {
  const entradas = await descargarEntradas();
  if (ES_SIMULACION) {
    console.log(`Detectados ${entradas.length} nombres.`);
    console.log(entradas.slice(0, 10));
    return;
  }

  if (!ES_REANUDACION) crearBase(entradas);
  const nombres = cargarNombres(ES_REANUDACION);
  if (!nombres.length) {
    console.log("No hay filas pendientes de visitas.");
    return;
  }

  const tituloPorNombre = new Map(
    entradas.map(({ nombre, titulo }) => [nombre.toLocaleLowerCase("es"), titulo])
  );
  const titulos = [...new Set(nombres.map((nombre) =>
    tituloPorNombre.get(nombre.toLocaleLowerCase("es")) || nombre
  ))];
  const titulosResueltos = await resolverTitulos(titulos);
  const grupos = new Map();

  for (const nombre of nombres) {
    const tituloOriginal = tituloPorNombre.get(nombre.toLocaleLowerCase("es")) || nombre;
    const titulo = titulosResueltos.get(tituloOriginal) || null;
    const clave = titulo || `sin-articulo:${nombre}`;
    if (!grupos.has(clave)) grupos.set(clave, { titulo, nombres: [] });
    grupos.get(clave).nombres.push(nombre);
  }

  const periodo = periodoVisitas();
  const gruposUnicos = [...grupos.values()];
  const actualizaciones = [];
  let procesados = 0;
  let errores = 0;

  async function trabajador(indiceCompartido) {
    while (indiceCompartido.indice < gruposUnicos.length) {
      const grupo = gruposUnicos[indiceCompartido.indice++];
      let visitas = 0;
      try {
        if (grupo.titulo) visitas = await visitasMensuales(grupo.titulo, periodo);
      } catch (error) {
        errores++;
        console.warn(`No se pudieron consultar visitas de ${grupo.titulo}: ${error.message}`);
        continue;
      }

      for (const nombre of grupo.nombres) actualizaciones.push({ nombre, visitas });
      procesados += grupo.nombres.length;

      if (actualizaciones.length >= TAMANO_LOTE) {
        guardarVisitas(actualizaciones.splice(0, actualizaciones.length));
      }
      if (procesados && procesados % 100 < grupo.nombres.length) {
        console.log(`Visitas procesadas: ${procesados}/${nombres.length}`);
      }
      await esperar(100);
    }
  }

  const indices = { indice: 0 };
  await Promise.all(
    Array.from({ length: CONCURRENCIA }, () => trabajador(indices))
  );
  guardarVisitas(actualizaciones);

  const sinResolver = gruposUnicos
    .filter((grupo) => !grupo.titulo)
    .reduce((total, grupo) => total + grupo.nombres.length, 0);
  console.log(
    `Listo: ${procesados} nombres; promedio mensual para ${periodo.inicio.slice(0, 6)}-${periodo.fin.slice(0, 6)}.`
  );
  console.log(`Sin artículo o desambiguación: ${sinResolver}; fallos reanudables: ${errores}.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});