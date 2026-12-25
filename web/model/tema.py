from _tema import (
    _esta_en_tema,
    _frecuencia,
    _obtener_terminos,
    _palabras_ordenadas_del_tema,
    _sinonimos_de_tema,
    _temas,
)
from animal_cache import contiene_animal, pertenece_a_tema_cache
from itertools import islice

__all__ = [
    "esta_en_tema",
    "frecuencia",
    "iter_palabras_del_tema",
    "obtener_terminos",
    "palabras_del_tema",
    "pertenece_al_tema",
    "sinonimos_de_tema",
]


def obtener_terminos(tema, n=10, idioma="es"):
    """Devuelve hasta n etiquetas de Wikidata que pertenecen al tema."""
    if n <= 0:
        return []
    for nombre in _temas(tema):
        terminos = _obtener_terminos(nombre, n, idioma)
        if terminos:
            return list(terminos)
    return []


def esta_en_tema(tema, palabra, idioma="es"):
    """Comprueba pertenencia en SQLite y consulta Wikidata solo al llenar la caché."""
    palabra = palabra.strip()
    for nombre in _temas(tema):
        if nombre.casefold() in {"animal", "animales"}:
            if contiene_animal(palabra):
                return True
        elif pertenece_a_tema_cache(
            nombre,
            palabra,
            lambda tema_cache, palabra_cache: _esta_en_tema(
                tema_cache, palabra_cache, idioma
            ),
        ):
            return True
    return False


def pertenece_al_tema(palabra, roots):
    """Comprueba pertenencia en SQLite; Wikidata solo completa resultados ausentes."""
    return esta_en_tema(roots, palabra)


def palabras_del_tema(roots, n=100):
    """Devuelve palabras frecuentes cuya primera definición menciona el tema."""
    if n <= 0:
        return []
    return list(islice(_palabras_ordenadas_del_tema(_temas(roots)), n))


def iter_palabras_del_tema(roots):
    """Genera miembros de Wikidata de mayor a menor frecuencia."""
    yield from _palabras_ordenadas_del_tema(_temas(roots))


def sinonimos_de_tema(palabra, n=10):
    """Devuelve hasta n ejemplos descendientes del tema, obtenidos de Wikidata."""
    return list(_sinonimos_de_tema(palabra, n))


def frecuencia(palabra):
    """Frecuencia Zipf de una palabra en español (0 si no aparece)."""
    return _frecuencia(palabra)


if __name__ == "__main__":
    print(pertenece_al_tema("perro", "animal"))