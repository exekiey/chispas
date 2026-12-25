const { execFile } = require("child_process");
const path = require("path");
const { analizarContextos } = require("./model_frequency");
const { ejecutarConLimite } = require("./concurrency_limiter");

const COMANDO_PYTHON = process.platform === "win32" ? "python" : "python3";
const CARPETA_DEL_MODELO = __dirname;
const RAIZ_DEL_PROYECTO = path.resolve(__dirname, "../..");
const MAXIMO_PALABRAS_MUESTRA = 100;
const MAXIMO_ZIPF = 8;
const MAXIMA_CONCURRENCIA = 4;

function esperar(milisegundos) {
  return new Promise((resolver) => setTimeout(resolver, milisegundos));
}

function obtenerDatosPython(tema, respuesta, cantidadMuestra, cantidadAnclas) {
  const script = [
    "import json, os, sys",
    "from itertools import islice",
    'sys.path.insert(0, os.environ["RAIZ_DEL_PROYECTO"])',
    "from tema import frecuencia, iter_palabras_del_tema, pertenece_al_tema, sinonimos_de_tema",
    'entrada = json.loads(os.environ["ENTRADA_JSON"])',
    'tema = entrada["tema"].strip()',
    'respuesta = entrada["respuesta"].strip()',
    'pertenece = pertenece_al_tema(respuesta, tema)',
    'resultado = {"perteneceAlTema": pertenece, "zipf": frecuencia(respuesta), "palabras": [], "sinonimos": []}',
    'if pertenece:',
    '    candidatas = list(islice(iter_palabras_del_tema(tema), entrada["cantidadMuestra"]))',
    '    resultado["palabras"] = [{"palabra": palabra, "zipf": frecuencia(palabra)} for palabra in candidatas]',
    '    resultado["sinonimos"] = sinonimos_de_tema(tema, entrada["cantidadAnclas"])',
    'print(json.dumps(resultado, ensure_ascii=False))',
  ].join("\n");

  const entorno = Object.assign({}, process.env, {
    PYTHONIOENCODING: "utf-8",
    PYTHONDONTWRITEBYTECODE: "1",
    RAIZ_DEL_PROYECTO: RAIZ_DEL_PROYECTO,
    ENTRADA_JSON: JSON.stringify({
      tema: tema,
      respuesta: respuesta,
      cantidadMuestra: cantidadMuestra,
      cantidadAnclas: cantidadAnclas,
    }),
  });

  return ejecutarConLimite(
    () => new Promise((resolver, rechazar) => {
      execFile(
        COMANDO_PYTHON,
        ["-c", script],
        {
          cwd: CARPETA_DEL_MODELO,
          env: entorno,
          maxBuffer: 50 * 1024 * 1024,
          encoding: "utf8",
        },
        (error, salida) => {
          if (error) {
            const detalle = error.stderr ? String(error.stderr).trim() : error.message;
            rechazar(new Error(detalle || "Falló la consulta a tema.py"));
            return;
          }

          try {
            const lineas = salida.trim().split(/\r?\n/);
            resolver(JSON.parse(lineas[lineas.length - 1]));
          } catch (errorDeParseo) {
            rechazar(new Error("tema.py no devolvió un resultado JSON válido: " + errorDeParseo.message));
          }
        }
      );
    })
  );
}

function rarezaDesdeZipf(zipf) {
  return Math.max(0, Math.min(1, (MAXIMO_ZIPF - zipf) / MAXIMO_ZIPF));
}

function rarezaContextualDeTermino(zipf, proporcionDelTema) {
  const rarezaLexica = rarezaDesdeZipf(Number(zipf) || 0);
  const proporcion = Math.max(0, Math.min(1, Number(proporcionDelTema) || 0));
  return rarezaLexica * proporcion;
}

function percentilEntreCategoria(valor, valores) {
  const comparables = valores
    .map((numero) => Number(numero) || 0)
    .filter((numero) => Number.isFinite(numero));
  if (comparables.length === 0) return 0;

  const iguales = comparables.filter((numero) => numero === valor).length;
  const inferiores = comparables.filter((numero) => numero < valor).length;
  return Math.max(0, Math.min(1, (inferiores + iguales / 2) / comparables.length));
}

function normalizarCandidata(palabra) {
  return String(palabra || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

function crearOpcionesDeContexto(configuracion, datosPython, cantidadAnclas) {
  const vistas = new Set();
  const mezclarAnclas = (listas) => listas
    .flat()
    .map((palabra) => String(palabra || "").trim())
    .filter((palabra) => {
      const normalizada = normalizarCandidata(palabra);
      if (!normalizada || vistas.has(normalizada)) return false;
      vistas.add(normalizada);
      return true;
    })
    .slice(0, cantidadAnclas + 1);

  const sinonimosAncla = mezclarAnclas([datosPython.sinonimos]);
  vistas.clear();
  const palabrasAncla = mezclarAnclas([
    datosPython.palabras.map((candidata) => candidata.palabra),
  ]);

  return {
    numeroApariciones: configuracion.numeroApariciones || 100,
    palabrasPorLado: configuracion.palabrasPorLado || 10,
    pausaEntrePeticionesMs: configuracion.pausaEntrePeticionesMs ?? 1000,
    mostrarProceso: false,
    sinonimosAncla: sinonimosAncla,
    palabrasAncla: palabrasAncla,
  };
}

/**
 * Estima el ingenio temático combinando rareza Zipf, proporción temática y
 * frecuencia contextual relativa frente a una muestra de palabras del tema.
 */
async function evaluarRarezaRespuesta(tema, respuesta, opciones) {
  const configuracion = opciones || {};
  const temaNormalizado = String(tema || "").trim();
  const respuestaNormalizada = String(respuesta || "").trim();
  if (!temaNormalizado || !respuestaNormalizada) {
    throw new Error("El tema y la respuesta son obligatorios.");
  }

  const cantidadMuestra = Math.max(
    1,
    Math.min(
      MAXIMO_PALABRAS_MUESTRA,
      Math.floor(configuracion.tamanoMuestra || MAXIMO_PALABRAS_MUESTRA)
    )
  );
  const cantidadAnclas = Math.max(1, Math.floor(configuracion.cantidadAnclas || 10));
  const toleranciaProporcion = Math.max(
    0,
    Math.min(1, configuracion.toleranciaProporcion ?? 0.1)
  );

  const datosPython = await obtenerDatosPython(
    temaNormalizado,
    respuestaNormalizada,
    Math.max(cantidadMuestra, cantidadAnclas + 1),
    cantidadAnclas
  );

  if (!datosPython.perteneceAlTema) {
    return {
      tema: temaNormalizado,
      respuesta: respuestaNormalizada,
      perteneceAlTema: false,
      score: 0,
      motivo: "La respuesta no pertenece al tema.",
      palabrasMuestra: 0,
      comparables: 0,
    };
  }

  const opcionesContexto = crearOpcionesDeContexto(
    configuracion,
    datosPython,
    cantidadAnclas
  );
  const vistaCandidatas = new Set();
  const palabrasMuestra = datosPython.palabras
    .slice(0, cantidadMuestra)
    .filter((candidata) => {
      const normalizada = normalizarCandidata(candidata.palabra);
      if (
        !normalizada ||
        normalizada === normalizarCandidata(respuestaNormalizada) ||
        vistaCandidatas.has(normalizada)
      ) {
        return false;
      }
      vistaCandidatas.add(normalizada);
      return true;
    });
  const palabrasAAnalizar = [respuestaNormalizada].concat(
    palabrasMuestra.map((candidata) => candidata.palabra)
  );
  const resultadosMuestra = new Array(palabrasMuestra.length);
  let resultadoObjetivo;
  const concurrencia = Math.max(
    1,
    Math.min(MAXIMA_CONCURRENCIA, Math.floor(configuracion.concurrencia || MAXIMA_CONCURRENCIA))
  );
  const pausaEntrePalabrasMs = Math.max(
    0,
    Number(configuracion.pausaEntrePalabrasMs ?? 0) || 0
  );
  let siguienteIndice = 0;

  async function analizarSiguientePalabra() {
    while (siguienteIndice < palabrasAAnalizar.length) {
      const indice = siguienteIndice;
      siguienteIndice += 1;
      if (pausaEntrePalabrasMs > 0) {
        await esperar(pausaEntrePalabrasMs);
      }

      const palabra = palabrasAAnalizar[indice];
      const resultado = await analizarContextos(palabra, temaNormalizado, opcionesContexto);
      if (indice === 0) {
        resultadoObjetivo = resultado;
      } else {
        const zipf = palabrasMuestra[indice - 1]?.zipf ?? 0;
        const rarezaContextual = rarezaContextualDeTermino(
          zipf,
          resultado.proporcionDelTema
        );
        resultadosMuestra[indice - 1] = {
          palabra: palabra,
          proporcionDelTema: resultado.proporcionDelTema,
          aparicionesAnalizadas: resultado.aparicionesAnalizadas,
          frecuenciaZipf: zipf,
          rarezaContextual: rarezaContextual,
          pesoContextual: resultado.proporcionDelTema * resultado.aparicionesAnalizadas,
        };
      }
    }
  }

  const trabajadores = Math.min(concurrencia, palabrasAAnalizar.length);
  await Promise.all(
    Array.from({ length: trabajadores }, () => analizarSiguientePalabra())
  );

  const proporcionObjetivo = resultadoObjetivo.proporcionDelTema;
  const frecuenciaAbsolutaObjetivo = resultadoObjetivo.aparicionesAnalizadas;
  const pesoObjetivo = proporcionObjetivo * frecuenciaAbsolutaObjetivo;
  const comparables = resultadosMuestra.filter(
    (resultado) =>
      Math.abs(resultado.proporcionDelTema - proporcionObjetivo) <= toleranciaProporcion
  );
  const pesoMuestraComparable = comparables.reduce(
    (total, resultado) => total + resultado.pesoContextual,
    0
  );
  const pesoContextualTotal = pesoObjetivo + pesoMuestraComparable;
  const proporcionContextualRelativa =
    comparables.length > 0 && pesoContextualTotal > 0
      ? pesoObjetivo / pesoContextualTotal
      : 0;
  const rareza = rarezaDesdeZipf(datosPython.zipf);
  const rarezaContextualObjetivo = rarezaContextualDeTermino(
    datosPython.zipf,
    proporcionObjetivo
  );
  const distribucionContextual = resultadosMuestra
    .filter((resultado) => resultado.aparicionesAnalizadas > 0)
    .map((resultado) => resultado.rarezaContextual);
  distribucionContextual.push(rarezaContextualObjetivo);
  const percentilContextual = percentilEntreCategoria(
    rarezaContextualObjetivo,
    distribucionContextual
  );
  const scoreContextualBruto = rareza * proporcionObjetivo * proporcionContextualRelativa;
  const score = 100 * percentilContextual;

  return {
    tema: temaNormalizado,
    respuesta: respuestaNormalizada,
    perteneceAlTema: true,
    score: Math.round(score * 100) / 100,
    rareza: rareza,
    rarezaContextual: rarezaContextualObjetivo,
    percentilContextual: percentilContextual,
    scoreContextualBruto: scoreContextualBruto,
    frecuenciaZipf: datosPython.zipf,
    proporcionDelTema: proporcionObjetivo,
    aparicionesAnalizadas: frecuenciaAbsolutaObjetivo,
    proporcionContextualRelativa: proporcionContextualRelativa,
    palabrasMuestra: resultadosMuestra.length,
    palabrasMuestraSolicitadas: cantidadMuestra,
    comparables: comparables.length,
    pesoMuestraComparable: pesoMuestraComparable,
    fuenteMedicion: "wikipedia",
    detalleMuestra: resultadosMuestra,
  };
}

module.exports = {
  evaluarRarezaRespuesta: evaluarRarezaRespuesta,
  rarezaContextualDeTermino: rarezaContextualDeTermino,
  percentilEntreCategoria: percentilEntreCategoria,
};

if (require.main === module) {
  evaluarRarezaRespuesta("colores", "rojo", {
    tamanoMuestra: 5,
    numeroApariciones: 20,
    concurrencia: 3,
  })
    .then((resultado) => console.log(resultado.score))
    .catch((error) => {
      console.error("No se pudo evaluar la respuesta:", error.message);
      process.exitCode = 1;
    });
}
