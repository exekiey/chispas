"""
Temas y palabras con Wikidata (versión rápida, sin caché en disco).

- obtener_terminos(tema, n): devuelve n elementos que pertenecen al tema.
- esta_en_tema(tema, palabra): dice si la palabra pertenece al tema.

Requiere: pip install requests
"""

import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

import requests

API_URL = "https://www.wikidata.org/w/api.php"
SPARQL_URL = "https://query.wikidata.org/sparql"
TIMEOUT = 25

# Cambia el contacto por tu email o proyecto; ayuda a evitar los 429.
HEADERS = {
    "User-Agent": "TemasWikidata/2.0 (script educativo; contacto: tu_email@ejemplo.com)",
    "Accept-Encoding": "gzip",
}

INTERVALO_API = 0.1      # s mínimos entre peticiones al buscador
INTERVALO_SPARQL = 0.3   # s mínimos entre peticiones SPARQL
MAX_REINTENTOS = 4

_session = requests.Session()
_session.headers.update(HEADERS)
_lock = threading.Lock()
_ultima = {"api": 0.0, "sparql": 0.0}


# ----------------------------------------------------------------- utilidades
def _variantes(texto: str) -> list[str]:
    """El texto tal cual y versiones en singular ('colores' -> 'color')."""
    texto = texto.strip()
    candidatas = [texto]
    if texto.lower().endswith("es") and len(texto) > 4:
        candidatas.append(texto[:-2])
    if texto.lower().endswith("s") and len(texto) > 3:
        candidatas.append(texto[:-1])
    vistas, resultado = set(), []
    for c in candidatas:
        if c.lower() not in vistas:
            vistas.add(c.lower())
            resultado.append(c)
    return resultado


def _es_qid(texto: str) -> bool:
    return re.fullmatch(r"Q\d+", texto.strip(), flags=re.IGNORECASE) is not None


# --------------------------------------------------------------- llamadas web
def _get(url: str, params: dict, canal: str, intervalo: float) -> dict:
    """GET con pausa mínima (segura entre hilos) y reintentos ante 429/5xx."""
    for intento in range(MAX_REINTENTOS):
        # Reservamos un hueco de tiempo; la petición en sí va fuera del lock
        with _lock:
            ahora = time.monotonic()
            hueco = max(ahora, _ultima[canal] + intervalo)
            _ultima[canal] = hueco
        espera = hueco - ahora
        if espera > 0:
            time.sleep(espera)

        resp = _session.get(url, params=params, timeout=TIMEOUT)

        if resp.status_code in (429, 502, 503, 504):
            retry_after = resp.headers.get("Retry-After")
            if retry_after and retry_after.isdigit():
                pausa = int(retry_after)
            else:
                pausa = 2 ** intento  # 1, 2, 4, 8 s
            print(f"  [{resp.status_code}] esperando {pausa}s...")
            time.sleep(pausa)
            continue

        resp.raise_for_status()
        return resp.json()

    raise requests.RequestException(f"Demasiados reintentos fallidos para {url}")


def _sparql(query: str) -> dict:
    return _get(SPARQL_URL, {"query": query, "format": "json"}, "sparql", INTERVALO_SPARQL)


def _buscar_una(texto: str, idioma: str, limite: int) -> list[str]:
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
    return [r["id"] for r in datos.get("search", [])]


@lru_cache(maxsize=128)  # solo RAM, no ocupa disco
def _buscar_entidades(texto: str, idioma: str, limite: int) -> tuple[str, ...]:
    """QIDs que mejor encajan con `texto`; las variantes se buscan en paralelo."""
    if _es_qid(texto):
        return (texto.strip().upper(),)

    variantes = _variantes(texto)
    with ThreadPoolExecutor(max_workers=len(variantes)) as pool:
        resultados = list(pool.map(lambda v: _buscar_una(v, idioma, limite), variantes))

    qids: list[str] = []
    for lista in resultados:  # se conserva el orden de prioridad de las variantes
        for q in lista:
            if q not in qids:
                qids.append(q)
    return tuple(qids)


# ----------------------------------------------------------------- funciones
# Caminos de menor a mayor profundidad. Cuanto más corto, más rápido.
_NIVELES = [
    # Nivel 1: hijos directos (instancia o subclase)
    "{ ?item wdt:P31 wd:%(q)s } UNION { ?item wdt:P279 wd:%(q)s }",
    # Nivel 2: hasta dos saltos
    "{ ?item wdt:P31/wdt:P279 wd:%(q)s } UNION { ?item wdt:P279/wdt:P279 wd:%(q)s }"
    " UNION { ?item wdt:P31/wdt:P279/wdt:P279 wd:%(q)s }"
    " UNION { ?item wdt:P279/wdt:P279/wdt:P279 wd:%(q)s }",
]
_NIVEL_COMPLETO = (
    "{ ?item wdt:P279+ wd:%(q)s } UNION { ?item wdt:P31/wdt:P279* wd:%(q)s }"
)


def _consulta(patron: str, n: int, ordenar: bool) -> str:
    if ordenar:
        return f"""
        SELECT DISTINCT ?label ?sl WHERE {{
          {patron}
          ?item wikibase:sitelinks ?sl .
          ?item rdfs:label ?label .
          FILTER(lang(?label) = "IDIOMA")
        }}
        ORDER BY DESC(?sl)
        LIMIT {n}
        """
    return f"""
    SELECT DISTINCT ?label WHERE {{
      {patron}
      ?item rdfs:label ?label .
      FILTER(lang(?label) = "IDIOMA")
    }}
    LIMIT {n}
    """


@lru_cache(maxsize=64)  # solo RAM
def _miembros_de_tema(qid_tema: str, n: int, idioma: str) -> tuple[str, ...]:
    """Hasta n etiquetas del tema, buscando por niveles (rápido primero)."""
    etiquetas: list[str] = []

    def añadir(datos: dict) -> None:
        for fila in datos["results"]["bindings"]:
            e = fila["label"]["value"]
            if e not in etiquetas:
                etiquetas.append(e)

    # Niveles acotados, ordenados por popularidad
    for nivel in _NIVELES:
        consulta = _consulta(nivel % {"q": qid_tema}, n, ordenar=True)
        try:
            añadir(_sparql(consulta.replace("IDIOMA", idioma)))
        except requests.RequestException:
            continue
        if len(etiquetas) >= n:
            return tuple(etiquetas[:n])

    # Último recurso: recorrido completo, sin ordenar (más lento pero acotado)
    consulta = _consulta(_NIVEL_COMPLETO % {"q": qid_tema}, n, ordenar=False)
    try:
        añadir(_sparql(consulta.replace("IDIOMA", idioma)))
    except requests.RequestException:
        pass
    return tuple(etiquetas[:n])


def obtener_terminos(tema: str, n: int = 10, idioma: str = "es") -> list[str]:
    """Devuelve hasta `n` elementos del tema (p. ej. 'colores' -> rojo, azul...)."""
    for qid in _buscar_entidades(tema, idioma, 5):
        terminos = _miembros_de_tema(qid, n, idioma)
        if terminos:
            return list(terminos)
    return []


@lru_cache(maxsize=256)  # solo RAM
def esta_en_tema(tema: str, palabra: str, idioma: str = "es") -> bool:
    """True si `palabra` es instancia/subclase del `tema` (o de un descendiente)."""
    # Tema y palabra se buscan a la vez
    with ThreadPoolExecutor(max_workers=2) as pool:
        f_tema = pool.submit(_buscar_entidades, tema, idioma, 3)
        f_palabra = pool.submit(_buscar_entidades, palabra, idioma, 10)
        qids_tema, qids_palabra = f_tema.result(), f_palabra.result()

    if not qids_tema or not qids_palabra:
        return False

    temas = " ".join(f"wd:{q}" for q in qids_tema)
    palabras = " ".join(f"wd:{q}" for q in qids_palabra)
    consulta = f"""
    ASK {{
      VALUES ?tema {{ {temas} }}
      VALUES ?palabra {{ {palabras} }}
      ?palabra wdt:P31?/wdt:P279* ?tema .
    }}
    """
    return bool(_sparql(consulta)["boolean"])


# ----------------------)