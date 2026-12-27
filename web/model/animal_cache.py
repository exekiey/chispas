import sqlite3
from pathlib import Path


DATABASE_PATH = (
    Path(__file__).resolve().parents[2] / "database_generator" / "themes.sqlite3"
)


def nombres_animales():
    if not DATABASE_PATH.exists():
        return ()
    try:
        with sqlite3.connect(DATABASE_PATH) as conexion:
            return tuple(
                fila[0]
                for fila in conexion.execute("SELECT name FROM themes ORDER BY rowid")
            )
    except sqlite3.OperationalError:
        return ()


def contiene_animal(nombre):
    nombre = nombre.strip()
    if not nombre or not nombres_animales():
        return False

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
    print(f"Nombres cacheados: {len(nombres_animales())}")