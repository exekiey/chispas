import re
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from itertools import islice

import requests
from wordfreq import zipf_frequency
from definitions import get_word_definitions
import wn
from animal_cache import nombres_animales

API_URL = "https://www.wikidata.org/w/api.php"
SPARQL_URL = "https://query.wikidata.org/sparql"
TIMEOUT = 25
HEADERS = {
    "User-Agent": "Chispas/1.0 (uso educativo)",
    "Accept-Encoding": "gzip",
}

INTERVALO_API = 0.1
INTERVALO_SPARQL = 0.3
MAX_REINTENTOS = 4

_session = requests.Session()
_session.headers.update(HEADERS)
_lock = threading.Lock()
_ultima = {"api": 0.0, "sparql": 0.0}


def _traza(etapa, mensaje):
    #print(f"[tema:{etapa}] {mensaje}", flush=True)
    pass

def _variantes(texto):
    candidatas = [texto.strip()]
    if texto.lower().endswith("es") and len(texto) > 4:
        candidatas.append(texto[:-2])
    if texto.lower().endswith("s") and len(texto) > 3:
        candidatas.append(texto[:-1])
    resultado = []
    vistas = set()
    for candidata in candidatas:
        if candidata.lower() not in vistas:
            vistas.add(candidata.lower())
            resultado.append(candidata)
    return resultado


def _es_qid(texto):
    return re.fullmatch(r"Q\d+", texto.strip(), flags=re.IGNORECASE) is not None


def _get(url, params, canal, intervalo):
    for intento in range(MAX_REINTENTOS):
        with _lock:
            ahora = time.monotonic()
            hueco = max(ahora, _ultima[canal] + intervalo)
            _ultima[canal] = hueco
        espera = hueco - ahora
        if espera > 0:
            time.sleep(espera)

        respuesta = _session.get(url, params=params, timeout=TIMEOUT)
        if respuesta.status_code in (429, 502, 503, 504):
            retry_after = respuesta.headers.get("Retry-After")
            pausa = int(retry_after) if retry_after and retry_after.isdigit() else 2 ** intento
            time.sleep(pausa)
            continue

        respuesta.raise_for_status()
        return respuesta.json()

    raise requests.RequestException(f"Demasiados reintentos fallidos para {url}")


def _sparql(consulta):
    return _get(
        SPARQL_URL,
        {"query": consulta, "format": "json"},
        "sparql",
        INTERVALO_SPARQL,
    )


def _buscar_una(texto, idioma, limite):
    datos = _get(
        API_URL,
        {
            "action": "wbsearchentities",
            "search": texto,
            "language": idioma,
            "uselang": idioma,
            "type": "item",
            "limit": limite,
            "format": "json",
        },
        "api",
        INTERVALO_API,
    )
    return [resultado["id"] for resultado in datos.get("search", [])]


@lru_cache(maxsize=128)
def _buscar_entidades(texto, idioma, limite):
    if _es_qid(texto):
        qids = (texto.strip().upper(),)
        _traza("búsqueda", f"{texto!r} ya es un QID: {qids}")
        return qids

    variantes = _variantes(texto)
    with ThreadPoolExecutor(max_workers=len(variantes)) as pool:
        resultados = list(
            pool.map(lambda variante: _buscar_una(variante, idioma, limite), variantes)
        )

    qids = []
    for lista in resultados:
        for qid in lista:
            if qid not in qids:
                qids.append(qid)
    _traza("búsqueda", f"{texto!r} -> QIDs {qids}")
    return tuple(qids)


_NIVELES = [
    "{ ?item wdt:P31 wd:%(q)s } UNION { ?item wdt:P279 wd:%(q)s }",
    "{ ?item wdt:P31/wdt:P279 wd:%(q)s } UNION { ?item wdt:P279/wdt:P279 wd:%(q)s }"
    " UNION { ?item wdt:P31/wdt:P279/wdt:P279 wd:%(q)s }"
    " UNION { ?item wdt:P279/wdt:P279/wdt:P279 wd:%(q)s }",
]
_NIVEL_COMPLETO = (
    "{ ?item wdt:P279+ wd:%(q)s } UNION { ?item wdt:P31/wdt:P279* wd:%(q)s }"
)

def _consulta(patron, cantidad, ordenar):
    if ordenar:
        return f"""
        SELECT DISTINCT ?label ?sl WHERE {{
          {patron}
          ?item wikibase:sitelinks ?sl .
          ?item rdfs:label ?label .
          FILTER(lang(?label) = "es")
        }}
        ORDER BY DESC(?sl)
        LIMIT {cantidad}
        """
    return f"""
    SELECT DISTINCT ?label WHERE {{
      {patron}
      ?item rdfs:label ?label .
      FILTER(lang(?label) = "es")
    }}
    LIMIT {cantidad}
    """


@lru_cache(maxsize=128)
def _miembros_de_tema(qid_tema, cantidad):
    etiquetas = []

    def añadir(datos):
        for fila in datos["results"]["bindings"]:
            etiqueta = fila["label"]["value"]
            if etiqueta not in etiquetas:
                etiquetas.append(etiqueta)

    for numero_nivel, nivel in enumerate(_NIVELES, start=1):
        consulta = _consulta(nivel % {"q": qid_tema}, cantidad, ordenar=True)
        _traza("wikidata", f"consultando {qid_tema}, nivel {numero_nivel}, límite {cantidad}")
        datos = _sparql(consulta)
        etiquetas_nivel = [fila["label"]["value"] for fila in datos["results"]["bindings"]]
        _traza("wikidata", f"respuesta nivel {numero_nivel}: {etiquetas_nivel}")
        añadir(datos)
        if len(etiquetas) >= cantidad:
            _traza("wikidata", f"etiquetas acumuladas: {etiquetas[:cantidad]}")
            return tuple(etiquetas[:cantidad])

    consulta = _consulta(_NIVEL_COMPLETO % {"q": qid_tema}, cantidad, ordenar=False)
    _traza("wikidata", f"consultando {qid_tema}, nivel completo, límite {cantidad}")
    datos = _sparql(consulta)
    etiquetas_nivel = [fila["label"]["value"] for fila in datos["results"]["bindings"]]
    _traza("wikidata", f"respuesta nivel completo: {etiquetas_nivel}")
    añadir(datos)
    _traza("wikidata", f"etiquetas acumuladas: {etiquetas[:cantidad]}")
    return tuple(etiquetas[:cantidad])


def _temas(tema):
    if isinstance(tema, str):
        temas = (tema,)
    else:
        temas = tuple(tema)
    return tuple(str(nombre).strip() for nombre in temas if str(nombre).strip())


def _obtener_terminos(tema, cantidad, idioma="es"):
    _traza("términos", f"buscando {cantidad} términos para {tema!r}")
    for qid in _buscar_entidades(tema, idioma, 5):
        terminos = _miembros_de_tema(qid, cantidad)
        if terminos:
            _traza("términos", f"{tema!r} -> {terminos}")
            return terminos
    _traza("términos", f"sin resultados para {tema!r}")
    return ()


def _sinonimos_de_tema(tema, cantidad=10):
    if cantidad <= 0:
        return ()
    for nombre in _temas(tema):
        terminos = _obtener_terminos(nombre, cantidad)
        if terminos:
            _traza("sinónimos", f"claves para {nombre!r}: {terminos}")
            return terminos
    _traza("sinónimos", f"sin claves para {tema!r}")
    return ()


@lru_cache(maxsize=1)
def _garantizar_wn_espanol():
    ids_instalados = {lexicon.id for lexicon in wn.lexicons()}
    if "omw-es" in ids_instalados:
        return True

    _traza("wn", "descargando léxico español omw-es")
    try:
        wn.download("omw-es:1.4")
        ids_instalados = {lexicon.id for lexicon in wn.lexicons()}
        return "omw-es" in ids_instalados
    except Exception as error:
        _traza("wn", f"no se pudo descargar el léxico español: {error}")
        return False


def _sinonimos_de_tema_wn(tema, cantidad=10):
    if cantidad <= 0:
        return ()
    if not _garantizar_wn_espanol():
        return ()

    def contar_descendientes(synset):
        pendientes = list(synset.hyponyms())
        vistos = set()
        while pendientes and len(vistos) < 150:
            descendiente = pendientes.pop()
            if not hasattr(descendiente, "hyponyms") or descendiente in vistos:
                continue
            vistos.add(descendiente)
            pendientes.extend(descendiente.hyponyms())
        return len(vistos)

    def recorrer_raiz(raiz):
        pendientes = [(hiponimo, 1) for hiponimo in raiz.hyponyms()]
        candidatos = []
        vistos = set()
        while pendientes:
            synset, profundidad = pendientes.pop(0)
            if not hasattr(synset, "lemmas") or synset in vistos:
                continue
            vistos.add(synset)

            if profundidad < 2:
                pendientes.extend(
                    (hiponimo, profundidad + 1)
                    for hiponimo in synset.hyponyms()
                    if hasattr(hiponimo, "lemmas")
                )

            for lema in synset.lemmas():
                termino = str(lema).strip()
                clave = _normalizar(termino)
                frecuencia = zipf_frequency(clave, "es")
                if (
                    clave
                    and clave != _normalizar(nombre)
                    and clave.isalpha()
                    and clave == unicodedata.normalize("NFC", clave)
                    and 2.8 <= frecuencia <= 5.5
                ):
                    candidatos.append((frecuencia, profundidad, clave))
        return candidatos

    for nombre in _temas(tema):
        raices = [
            raiz
            for raiz in wn.synsets(nombre, lang="es", lexicon="omw-es")
            if raiz.pos == "n"
        ]
        raices.sort(key=contar_descendientes, reverse=True)

        candidatos = []
        for raiz in raices[:3]:
            candidatos.extend(recorrer_raiz(raiz))

        candidatos.sort(key=lambda elemento: (elemento[1], -elemento[0]))
        terminos = []
        vistos = set()
        for _, _, termino in candidatos:
            if termino not in vistos:
                vistos.add(termino)
                terminos.append(termino)
                if len(terminos) == cantidad:
                    break

        if terminos:
            return tuple(terminos)
    return ()


@lru_cache(maxsize=256)
def _esta_en_tema(tema, palabra, idioma):
    with ThreadPoolExecutor(max_workers=2) as pool:
        futuro_tema = pool.submit(_buscar_entidades, tema, idioma, 3)
        futuro_palabra = pool.submit(_buscar_entidades, palabra, idioma, 10)
        qids_tema = futuro_tema.result()
        qids_palabra = futuro_palabra.result()

    if not qids_tema or not qids_palabra:
        return False

    temas = " ".join(f"wd:{qid}" for qid in qids_tema)
    palabras = " ".join(f"wd:{qid}" for qid in qids_palabra)
    consulta = f"""
    ASK {{
      VALUES ?tema {{ {temas} }}
      VALUES ?palabra {{ {palabras} }}
      ?palabra wdt:P31?/wdt:P279* ?tema .
    }}
    """
    return bool(_sparql(consulta)["boolean"])


def _normalizar(palabra):
    return palabra.strip().lower()


def _normalizar_definicion(texto):
    texto = unicodedata.normalize("NFKD", texto.casefold())
    return "".join(caracter for caracter in texto if not unicodedata.combining(caracter))


def _palabras_clave_tema(temas: tuple[str, ...]) -> tuple[str, ...]:
    claves = []
    vistas = set()
    for tema in temas:
        for sinonimo in _sinonimos_de_tema_wn(tema, 10):
            clave = _normalizar_definicion(sinonimo)
            if clave and clave not in vistas:
                vistas.add(clave)
                claves.append(clave)
    _traza("claves", f"temas {temas} -> {claves}")
    return tuple(claves)


@lru_cache(maxsize=2048)
def _primera_definicion(palabra):
    try:
        definiciones = get_word_definitions(palabra)
    except requests.RequestException:
        _traza("definición", f"error consultando {palabra!r}")
        return ""
    definicion = definiciones[0] if definiciones else ""
    _traza("definición", f"{palabra!r} -> {definicion!r}")
    return definicion


def _definicion_pertenece_al_tema(definicion, claves):
    texto = _normalizar_definicion(definicion)
    return any(
        re.search(rf"(?<![a-z0-9]){re.escape(clave)}[a-z0-9]*(?![a-z0-9])", texto)
        is not None
        for clave in claves
    )


@lru_cache(maxsize=128)
def _nombres_comunes_de_tema(qid_tema, cantidad):
    consulta = f"""
        SELECT DISTINCT ?label WHERE {{
            ?item wdt:P31 wd:Q55983715 ;
                        wdt:P279+ wd:{qid_tema} ;
                        rdfs:label ?label .
      FILTER(lang(?label) = "es")
    }}
    LIMIT {cantidad}
    """
    datos = _sparql(consulta)
    return tuple(
        fila["label"]["value"]
        for fila in datos["results"]["bindings"]
    )


@lru_cache(maxsize=128)
def _vocabulario_tema(temas):
    temas = _temas(temas)
    palabras = []
    vistas = set()
    for tema in temas:
        if _normalizar(tema) in {"animal", "animales"}:
            terminos = nombres_animales()
            for termino in terminos:
                clave = _normalizar(termino)
                if clave and clave not in vistas:
                    vistas.add(clave)
                    palabras.append(clave)
            continue

        for qid in _buscar_entidades(str(tema).strip(), "es", 5):
            terminos = _nombres_comunes_de_tema(qid, 100)
            if not terminos:
                continue
            for termino in terminos:
                clave = _normalizar(termino)
                if clave and clave not in vistas:
                    vistas.add(clave)
                    palabras.append(clave)
            break

    return tuple(palabras)


def _palabras_ordenadas_del_tema(temas):
    candidatas = []
    for palabra in _vocabulario_tema(temas):
        if palabra.isalpha() and palabra.islower():
            candidatas.append(palabra)
    _traza("candidatas", f"instancias válidas de Wikidata: {candidatas}")

    candidatas_con_frecuencia = [
        (palabra, _frecuencia(palabra)) for palabra in candidatas
    ]
    candidatas_ordenadas = sorted(
        candidatas_con_frecuencia,
        key=lambda elemento: elemento[1],
        reverse=True,
    )
    for palabra, zipf in candidatas_ordenadas:
        _traza("frecuencia", f"{palabra!r}: Zipf {zipf}")
        yield palabra


def _frecuencia(palabra):
    return zipf_frequency(_normalizar(palabra), "es")

if __name__ == "__main__":
    print(_vocabulario_tema("animal"))