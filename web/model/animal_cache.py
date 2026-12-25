import re
import sqlite3
from pathlib import Path

import requests


PAGE_TITLE = "Wikiproyecto:Animales/Lista"
API_URL = "https://es.wikipedia.org/w/api.php"
DATABASE_PATH = Path(__file__).with_name("themes.sqlite3")
HEADERS = {"User-Agent": "Chispas/1.0 (uso educativo)"}


def _nombres_del_wikitexto(texto):
    nombres = []
    vistos = set()

    for linea in texto.splitlines():
        coincidencia = re.match(r"^\*+\s*(.*?)\s*$", linea)
        if not coincidencia:
            continue

        entrada = coincidencia.group(1)
        enlace = re.search(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", entrada)
        if enlace:
            nombre = (enlace.group(2) or enlace.group(1)).strip()
        else:
            nombre = entrada.split("[[", 1)[0].strip().rstrip(" (,:;")

        nombre = re.sub(r"'{2,5}", "", nombre)
        nombre = re.sub(r"\s+", " ", nombre).strip()
        clave = nombre.casefold()
        if nombre and clave not in vistos:
            vistos.add(clave)
            nombres.append(nombre)

    return tuple(nombres)


def _descargar_nombres():
    respuesta = requests.get(
        API_URL,
        params={
            "action": "parse",
            "page": PAGE_TITLE,
            "prop": "wikitext",
            "format": "json",
        },
        headers=HEADERS,
        timeout=40,
    )
    respuesta.raise_for_status()
    wikitexto = respuesta.json().get("parse", {}).get("wikitext", {}).get("*")
    if not wikitexto:
        raise ValueError(f"La página de Wikipedia no contiene wikitexto: {PAGE_TITLE}")

    nombres = _nombres_del_wikitexto(wikitexto)
    if not nombres:
        raise ValueError(f"No se encontraron nombres de animales en {PAGE_TITLE}")
    return nombres


def nombres_animales(refrescar=False):
    with sqlite3.connect(DATABASE_PATH) as conexion:
        conexion.execute(
            "CREATE TABLE IF NOT EXISTS themes (animals TEXT PRIMARY KEY COLLATE NOCASE)"
        )
        existentes = tuple(
            fila[0]
            for fila in conexion.execute("SELECT animals FROM themes ORDER BY rowid")
        )
    if existentes and not refrescar:
        return existentes

    nombres = _descargar_nombres()
    with sqlite3.connect(DATABASE_PATH) as conexion:
        conexion.execute("DELETE FROM themes")
        conexion.executemany(
            "INSERT OR IGNORE INTO themes (animals) VALUES (?)",
            ((nombre,) for nombre in nombres),
        )
        return tuple(
            fila[0]
            for fila in conexion.execute("SELECT animals FROM themes ORDER BY rowid")
        )


def contiene_animal(nombre):
    nombre = nombre.strip()
    if not nombre:
        return False

    nombres_animales()
    with sqlite3.connect(DATABASE_PATH) as conexion:
        conexion.create_collation(
            "UNICODE_NOCASE",
            lambda izquierda, derecha: (izquierda.casefold() > derecha.casefold())
            - (izquierda.casefold() < derecha.casefold()),
        )
        return conexion.execute(
            "SELECT 1 FROM themes WHERE animals = ? COLLATE UNICODE_NOCASE LIMIT 1",
            (nombre,),
        ).fetchone() is not None


def pertenece_a_tema_cache(tema, palabra, comprobar):
    tema = tema.strip()
    palabra = palabra.strip()
    if not tema or not palabra:
        return False

    clave_tema = tema.casefold()
    clave_palabra = palabra.casefold()
    with sqlite3.connect(DATABASE_PATH) as conexion:
        conexion.execute(
            """CREATE TABLE IF NOT EXISTS theme_checks (
                theme TEXT NOT NULL,
                animals TEXT NOT NULL,
                belongs INTEGER NOT NULL,
                PRIMARY KEY (theme, animals)
            )"""
        )
        fila = conexion.execute(
            "SELECT belongs FROM theme_checks WHERE theme = ? AND animals = ?",
            (clave_tema, clave_palabra),
        ).fetchone()

    if fila is None:
        pertenece = bool(comprobar(tema, palabra))
        with sqlite3.connect(DATABASE_PATH) as conexion:
            conexion.execute(
                """INSERT OR REPLACE INTO theme_checks (theme, animals, belongs)
                   VALUES (?, ?, ?)""",
                (clave_tema, clave_palabra, int(pertenece)),
            )
            fila = conexion.execute(
                "SELECT belongs FROM theme_checks WHERE theme = ? AND animals = ?",
                (clave_tema, clave_palabra),
            ).fetchone()

    return bool(fila[0])


if __name__ == "__main__":
    print(f"Nombres cacheados: {len(nombres_animales(refrescar=True))}")