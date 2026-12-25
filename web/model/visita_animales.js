import { writeFile } from "node:fs/promises";
import dns from "node:dns";
import net from "node:net";

// Priorizar IPv4 y dar más margen a cada intento de conexión
dns.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamilyAttemptTimeout?.(5000);

const ANIMALES = ["Agama arco iris"
];

const DESDE = "2025010100";
const HASTA = "2025123100";

// Cambia el contacto por el tuyo: Wikimedia pide identificarse
const HEADERS = { "User-Agent": "RarezaAnimales/1.0 (tu_correo@ejemplo.com)" };

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function pedir(url, intentos = 5) {
  for (let i = 0; i < intentos; i++) {
    let res;
    try {
      res = await fetch(url, { headers: HEADERS });
    } catch (err) {
      const motivo = err.cause?.code ?? err.message;
      if (i === intentos - 1) {
        throw new Error(`Sin conexión (${motivo}): ${url}`);
      }
      console.warn(`Fallo de red (${motivo}), reintentando...`);
      await esperar(2000 * (i + 1));
      continue;
    }
    if (res.status === 429) {
      await esperar(5000 * (i + 1));
      continue;
    }
    if (res.status === 404) return null; // sin datos
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
    return res.json();
  }
  throw new Error(`Demasiados reintentos: ${url}`);
}

// Sigue las redirecciones y detecta páginas de desambiguación
async function resolverArticulo(nombre) {
  const titulo = nombre.charAt(0).toUpperCase() + nombre.slice(1);
  const params = new URLSearchParams({
    action: "query",
    titles: titulo,
    redirects: "1",
    prop: "pageprops",
    ppprop: "disambiguation",
    format: "json",
    formatversion: "2",
  });
  const data = await pedir(`https://es.wikipedia.org/w/api.php?${params}`);
  const pagina = data?.query?.pages?.[0];
  if (!pagina || pagina.missing) return null;
  return {
    titulo: pagina.title,
    desambiguacion: pagina.pageprops?.disambiguation !== undefined,
  };
}

async function visitasMensuales(titulo) {
  const articulo = encodeURIComponent(titulo.replaceAll(" ", "_"));
  const url =
    "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/" +
    `es.wikipedia/all-access/user/${articulo}/monthly/${DESDE}/${HASTA}`;
  const data = await pedir(url);
  if (!data?.items?.length) return 0;
  const total = data.items.reduce((suma, mes) => suma + mes.views, 0);
  return Math.round(total / data.items.length);
}

async function main() {
  const resultados = [];

  for (const animal of ANIMALES) {
    const info = await resolverArticulo(animal);
    let visitas = null;
    let aviso = "";

    if (!info) {
      aviso = "no existe el artículo";
    } else if (info.desambiguacion) {
      aviso = "desambiguación: indica el título a mano";
    } else {
      visitas = await visitasMensuales(info.titulo);
    }

    resultados.push({ animal, articulo: info?.titulo ?? "", visitas, aviso });
    await esperar(200);
  }

  // De más raro (menos visitas) a más común; los que fallan, al final
  resultados.sort((a, b) => (a.visitas ?? Infinity) - (b.visitas ?? Infinity));

  const csv = [
    "animal,articulo,visitas_mensuales,aviso",
    ...resultados.map((r) =>
      [r.animal, r.articulo, r.visitas ?? "", r.aviso]
        .map((v) => `"${String(v).replaceAll('"', '""')}"`)
        .join(",")
    ),
  ].join("\n");

  await writeFile("visitas_animales.csv", csv, "utf8");
  console.table(resultados);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});