// analizar_contextos.js
// Uso:  node analizar_contextos.js
// Requiere: Node 18+ (usa fetch) y tema.py (con requests y wordfreq) en la misma carpeta.

const procesosHijos = require("child_process");
const { ejecutarConLimite } = require("./concurrency_limiter");

const COMANDO_PYTHON = process.platform === "win32" ? "python" : "python3";
const CARPETA_DE_TEMA_PY = __dirname;

const URL_API_WIKIPEDIA = "https://es.wikipedia.org/w/api.php";
// Pon aquí tu correo: Wikimedia limita menos a quien se identifica
const USER_AGENT = "Chispas/1.0 (uso educativo; contacto: tu_correo@ejemplo.com)";
const MAXIMO_PAGINAS_DE_RESULTADOS = 10;
const RESULTADOS_POR_PAGINA = 50;
const NUMERO_DE_ANCLAS = 10;
const MAXIMO_REINTENTOS = 6;
const ESPERA_BASE_REINTENTO_MS = 2000;
const PAUSA_ENTRE_PALABRAS_MS = 1000;

function esperarMilisegundos(milisegundos) {
  return new Promise(function (resolver) {
    setTimeout(resolver, milisegundos);
  });
}

// minúsculas y sin tildes, para comparar palabras
function normalizarTexto(texto) {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

// la palabra del contexto coincide con la palabra objetivo (o con su plural simple)
function coincideConPalabraObjetivo(palabraDelContexto, palabraObjetivo) {
  return (
    palabraDelContexto === palabraObjetivo ||
    palabraDelContexto === palabraObjetivo + "s" ||
    palabraDelContexto === palabraObjetivo + "es"
  );
}

function listaContiene(lista, elemento) {
  return lista.indexOf(elemento) !== -1;
}

/**
 * Pide una URL a Wikipedia y, si responde 429 (demasiadas peticiones) o un error 5xx,
 * espera y reintenta. Si la respuesta trae Retry-After, espera ese tiempo.
 */
async function pedirConReintentos(url) {
  for (let intento = 0; intento <= MAXIMO_REINTENTOS; intento++) {
    let respuestaHttp;
    try {
      respuestaHttp = await ejecutarConLimite(() =>
        fetch(url, { headers: { "User-Agent": USER_AGENT } })
      );
    } catch (error) {
      if (intento === MAXIMO_REINTENTOS) {
        const causa = error.cause && error.cause.code
          ? error.cause.code + ": " + error.message
          : error.message;
        throw new Error("No se pudo conectar con Wikipedia: " + causa, { cause: error });
      }

      const esperaMs = ESPERA_BASE_REINTENTO_MS * Math.pow(2, intento);
      await esperarMilisegundos(esperaMs);
      continue;
    }

    if (respuestaHttp.ok) {
      return respuestaHttp;
    }

    const sePuedeReintentar = respuestaHttp.status === 429 || respuestaHttp.status >= 500;
    if (!sePuedeReintentar || intento === MAXIMO_REINTENTOS) {
      throw new Error("Wikipedia respondió " + respuestaHttp.status);
    }

    // espera: Retry-After si existe, si no 2s, 4s, 8s...
    let esperaMs = ESPERA_BASE_REINTENTO_MS * Math.pow(2, intento);
    const retryAfter = respuestaHttp.headers.get("retry-after");
    if (retryAfter) {
      const segundos = Number(retryAfter);
      if (!isNaN(segundos)) {
        esperaMs = segundos * 1000;
      }
    }
    await esperarMilisegundos(esperaMs);
  }
}

/** Ejecuta un script de Python y devuelve el JSON que imprime en su última línea. */
function ejecutarPython(scriptDePython, variablesDeEntorno) {
  const entornoDelProceso = Object.assign({}, process.env, variablesDeEntorno, {
    PYTHONIOENCODING: "utf-8",
    PYTHONDONTWRITEBYTECODE: "1",
  });

  return ejecutarConLimite(
    () => new Promise(function (resolver, rechazar) {
      procesosHijos.execFile(
        COMANDO_PYTHON,
        ["-c", scriptDePython],
        { cwd: CARPETA_DE_TEMA_PY, env: entornoDelProceso, maxBuffer: 50 * 1024 * 1024 },
        function (error, salidaEstandar) {
          if (error) {
            rechazar(error);
            return;
          }
          // Python puede imprimir avisos antes: el resultado es la última línea
          const lineasDeSalida = salidaEstandar.trim().split("\n");
          resolver(JSON.parse(lineasDeSalida[lineasDeSalida.length - 1]));
        }
      );
    })
  );
}

/** Llama a sinonimos_de_tema(palabra, n) y devuelve ejemplos relacionados de Wikidata. */
function obtenerSinonimosDelTemaDesdePython(palabraDelTema, cantidadDeSinonimos) {
  const scriptDePython =
    "import os, json\n" +
    "from tema import sinonimos_de_tema\n" +
    'argumentos = json.loads(os.environ["ARGUMENTOS_JS"])\n' +
    "print(json.dumps(sinonimos_de_tema(*argumentos), ensure_ascii=False))\n";

  return ejecutarPython(scriptDePython, {
    ARGUMENTOS_JS: JSON.stringify([palabraDelTema, cantidadDeSinonimos]),
  });
}

function decodificarEntidadesHtml(textoHtml) {
  let texto = textoHtml;
  texto = texto.replace(/&quot;/g, '"');
  texto = texto.replace(/&#0?39;/g, "'");
  texto = texto.replace(/&lt;/g, "<");
  texto = texto.replace(/&gt;/g, ">");
  texto = texto.replace(/&nbsp;/g, " ");
  texto = texto.replace(/&amp;/g, "&");
  return texto;
}

// Convierte el fragmento (snippet) de Wikipedia en una lista de palabras,
// marcando cuáles son la palabra buscada
function extraerPalabrasDelFragmento(fragmentoHtml) {
  let texto = fragmentoHtml;
  texto = texto.replace(/<span class="searchmatch">/g, "\u0001");
  texto = texto.replace(/<\/span>/g, "\u0002");
  texto = texto.replace(/<[^>]+>/g, "");
  texto = decodificarEntidadesHtml(texto);

  const palabrasDelFragmento = [];
  const patronDePalabras = /\u0001([^\u0002]*)\u0002|[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g;
  let coincidenciaActual = patronDePalabras.exec(texto);
  while (coincidenciaActual !== null) {
    if (coincidenciaActual[1] !== undefined) {
      const textoAnterior = texto.slice(0, coincidenciaActual.index);
      const esInicioDeOracion =
        textoAnterior.trim().length === 0 || /[.\n\r]\s*$/.test(textoAnterior);
      palabrasDelFragmento.push({
        texto: coincidenciaActual[1],
        esLaPalabraBuscada: true,
        esInicioDeOracion: esInicioDeOracion,
      });
    } else {
      palabrasDelFragmento.push({ texto: coincidenciaActual[0], esLaPalabraBuscada: false });
    }
    coincidenciaActual = patronDePalabras.exec(texto);
  }
  return palabrasDelFragmento;
}

/** Llama a sinonimos_de_tema(palabra, n) de tema.py y devuelve ejemplos relacionados. */
function obtenerSinonimosDesdePython(palabraDelTema, cantidad) {
  const scriptDePython =
    "import os, json\n" +
    "from tema import sinonimos_de_tema\n" +
    'argumentos = json.loads(os.environ["ARGUMENTOS_JS"])\n' +
    "print(json.dumps(sinonimos_de_tema(*argumentos), ensure_ascii=False))\n";

  return ejecutarPython(scriptDePython, {
    ARGUMENTOS_JS: JSON.stringify([palabraDelTema, cantidad]),
  });
}

/** Llama a palabras_del_tema(tema, n) de tema.py y devuelve la lista. */
function obtenerPalabrasDelTemaDesdePython(palabraDelTema, cantidad) {
  const scriptDePython =
    "import os, json\n" +
    "from tema import palabras_del_tema\n" +
    'argumentos = json.loads(os.environ["ARGUMENTOS_JS"])\n' +
    "print(json.dumps(palabras_del_tema(*argumentos), ensure_ascii=False))\n";

  return ejecutarPython(scriptDePython, {
    ARGUMENTOS_JS: JSON.stringify([[palabraDelTema], cantidad]),
  });
}

/**
 * Analiza hasta `numeroApariciones` apariciones de `palabraAnalizada` en Wikipedia (es)
 * y comprueba en cada una si el contexto usa la palabra del tema, alguno de sus sinónimos
 * o alguna de las palabras más frecuentes del tema.
 *
 * palabraAnalizada = palabra a analizar, ej. "llama"
 * tema             = palabra que designa el tema, ej. "animal"
 * opciones (todas opcionales):
 *   numeroApariciones (100),
 *   palabrasPorLado (10),
 *   pausaEntrePeticionesMs (1000),
 *   sinonimosAncla (si ya los tienes; si no, se piden a Python),
 *   palabrasAncla   (si ya las tienes; si no, se piden a Python)
 */
async function analizarContextos(palabraAnalizada, tema, opciones) {
  const configuracion = opciones || {};
  const numeroApariciones = configuracion.numeroApariciones || 100;
  const palabrasPorLado = configuracion.palabrasPorLado || 10;
  const pausaEntrePeticionesMs = configuracion.pausaEntrePeticionesMs || 1000;
  const palabraAnalizadaNormalizada = normalizarTexto(palabraAnalizada);
  const palabraDelTema = normalizarTexto(tema);

  // 1) Dos listas de anclas:
  //    - sinonimosDelTema: ejemplos relacionados (sinonimos_de_tema)
  //    - palabrasDelTema:  mejores ejemplos del tema (palabras_del_tema)
  //    Se piden n+1 de cada una por si la propia palabra analizada aparece y hay que descartarla.
  let sinonimosDelTema = configuracion.sinonimosAncla;
  let palabrasDelTema = configuracion.palabrasAncla;

  if (!sinonimosDelTema) {
    sinonimosDelTema = await obtenerSinonimosDesdePython(
      palabraDelTema,
      NUMERO_DE_ANCLAS + 1
    );
  }
  if (!palabrasDelTema) {
    palabrasDelTema = await obtenerPalabrasDelTemaDesdePython(
      palabraDelTema,
      NUMERO_DE_ANCLAS + 1
    );
  }

  // Construir las dos listas de anclas (filtrando la palabra analizada y limitando a NUMERO_DE_ANCLAS)
  const anclasSinonimos = [];
  for (let i = 0; i < sinonimosDelTema.length; i++) {
    const palabra = sinonimosDelTema[i];
    if (
      normalizarTexto(palabra) !== palabraAnalizadaNormalizada &&
      anclasSinonimos.length < NUMERO_DE_ANCLAS
    ) {
      anclasSinonimos.push(palabra);
    }
  }

  const anclasPalabras = [];
  for (let i = 0; i < palabrasDelTema.length; i++) {
    const palabra = palabrasDelTema[i];
    if (
      normalizarTexto(palabra) !== palabraAnalizadaNormalizada &&
      anclasPalabras.length < NUMERO_DE_ANCLAS
    ) {
      anclasPalabras.push(palabra);
    }
  }

  // Palabras objetivo: [tema] + sinónimos + palabras del tema, deduplicado
  const palabrasObjetivo = [];
  const candidatas = [palabraDelTema]
    .concat(anclasSinonimos)
    .concat(anclasPalabras);
  for (let i = 0; i < candidatas.length; i++) {
    const palabraNormalizada = normalizarTexto(candidatas[i]);
    if (
      palabraNormalizada !== palabraAnalizadaNormalizada &&
      !listaContiene(palabrasObjetivo, palabraNormalizada)
    ) {
      palabrasObjetivo.push(palabraNormalizada);
    }
  }

  // 2) Apariciones de la palabra en Wikipedia y análisis de su contexto
  const detalleApariciones = [];
  let desplazamientoDeResultados = 0;
  let numeroDePagina = 0;

  while (
    numeroDePagina < MAXIMO_PAGINAS_DE_RESULTADOS &&
    detalleApariciones.length < numeroApariciones
  ) {
    const parametrosDeBusqueda = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: '"' + palabraAnalizada + '"',
      srnamespace: "0",
      srlimit: String(RESULTADOS_POR_PAGINA),
      sroffset: String(desplazamientoDeResultados),
      srprop: "snippet",
      format: "json",
      formatversion: "2",
    });

    const respuestaHttp = await pedirConReintentos(
      URL_API_WIKIPEDIA + "?" + parametrosDeBusqueda.toString()
    );
    const respuestaWikipedia = await respuestaHttp.json();

    let articulosEncontrados = [];
    if (respuestaWikipedia.query && respuestaWikipedia.query.search) {
      articulosEncontrados = respuestaWikipedia.query.search;
    }

    for (let a = 0; a < articulosEncontrados.length; a++) {
      const articuloEncontrado = articulosEncontrados[a];
      const palabrasDelFragmento = extraerPalabrasDelFragmento(articuloEncontrado.snippet);

      for (let posicion = 0; posicion < palabrasDelFragmento.length; posicion++) {
        if (detalleApariciones.length >= numeroApariciones) {
          break;
        }

        // solo apariciones exactas de la palabra (no "llamada", "llamar"...)
        const palabraEnPosicion = palabrasDelFragmento[posicion];
        if (!palabraEnPosicion.esLaPalabraBuscada) {
          continue;
        }
        if (normalizarTexto(palabraEnPosicion.texto) !== palabraAnalizadaNormalizada) {
          continue;
        }
        if (
          /^[A-ZÁÉÍÓÚÜÑ]/.test(palabraEnPosicion.texto) &&
          !palabraEnPosicion.esInicioDeOracion
        ) {
          continue;
        }

        // palabras de contexto: a cada lado de la aparición
        let posicionInicial = posicion - palabrasPorLado;
        if (posicionInicial < 0) {
          posicionInicial = 0;
        }
        let posicionFinal = posicion + palabrasPorLado + 1;
        if (posicionFinal > palabrasDelFragmento.length) {
          posicionFinal = palabrasDelFragmento.length;
        }

        const textosDelContexto = [];
        const textosMarcados = [];
        const palabrasObjetivoEncontradas = [];
        const coincidencias = [];
        for (let j = posicionInicial; j < posicionFinal; j++) {
          const textoDeLaPalabra = palabrasDelFragmento[j].texto;
          textosDelContexto.push(textoDeLaPalabra);
          if (j === posicion) {
            textosMarcados.push("*" + textoDeLaPalabra + "*"); // la palabra analizada
            continue; // la propia palabra analizada no cuenta
          }
          textosMarcados.push(textoDeLaPalabra);
          const palabraAlrededorNormalizada = normalizarTexto(textoDeLaPalabra);
          for (let k = 0; k < palabrasObjetivo.length; k++) {
            const palabraObjetivo = palabrasObjetivo[k];
            if (
              coincideConPalabraObjetivo(palabraAlrededorNormalizada, palabraObjetivo) &&
              !listaContiene(palabrasObjetivoEncontradas, palabraObjetivo)
            ) {
              palabrasObjetivoEncontradas.push(palabraObjetivo);
              coincidencias.push({
                palabraDelContexto: textoDeLaPalabra,
                palabraObjetivo: palabraObjetivo,
              });
            }
          }
        }

        detalleApariciones.push({
          tituloDelArticulo: articuloEncontrado.title,
          textoDelContexto: textosDelContexto.join(" "),
          textoMarcado: textosMarcados.join(" "),
          seUsaComoElTema: palabrasObjetivoEncontradas.length > 0,
          palabrasObjetivoEncontradas: palabrasObjetivoEncontradas,
          coincidencias: coincidencias,
        });
      }

      if (detalleApariciones.length >= numeroApariciones) {
        break;
      }
    }

    // no hay más resultados
    if (!respuestaWikipedia.continue || !respuestaWikipedia.continue.sroffset) {
      break;
    }
    desplazamientoDeResultados = respuestaWikipedia.continue.sroffset;
    numeroDePagina = numeroDePagina + 1;
    await esperarMilisegundos(pausaEntrePeticionesMs);
  }

  let aparicionesDelTema = 0;
  for (let i = 0; i < detalleApariciones.length; i++) {
    if (detalleApariciones[i].seUsaComoElTema) {
      aparicionesDelTema = aparicionesDelTema + 1;
    }
  }

  let proporcionDelTema = 0;
  if (detalleApariciones.length > 0) {
    proporcionDelTema = aparicionesDelTema / detalleApariciones.length;
  }

  return {
    palabraAnalizada: palabraAnalizada,
    palabraDelTema: palabraDelTema,
    palabrasAnclaSinonimos: anclasSinonimos,
    palabrasAnclaTema: anclasPalabras,
    palabrasAncla: anclasSinonimos.concat(anclasPalabras),
    aparicionesAnalizadas: detalleApariciones.length,
    aparicionesDelTema: aparicionesDelTema,
    proporcionDelTema: proporcionDelTema,
    detalleApariciones: detalleApariciones,
  };
}

module.exports = {
  analizarContextos: analizarContextos,
};

console.log(analizarContextos("perro", "animal"))