import requests
import re
from typing import List, Optional

def get_word_definitions(word: str) -> List[str]:
    # v=es activa el vocabulario en español; md=dp devuelve definiciones y partes
    # de la oración. sp={word} fuerza la coincidencia ortográfica.
    url = f"https://api.datamuse.com/words?v=es&md=dp&sp={word}"
    resp = requests.get(url, timeout=10)
    if resp.status_code != 200:
        return []
    data = resp.json()
    definiciones = []
    for item in data:
        # A veces Datamuse devuelve "defs" como lista de cadenas "parte: definición"
        defs = item.get("defs")
        if defs:
            for d in defs:
                # Eliminamos el prefijo de categoría gramatical si existe (p. ej. "n: ")
                texto = re.sub(r"^[a-z]+:\s*", "", d)
                if texto:
                    definiciones.append(texto)
    return definiciones