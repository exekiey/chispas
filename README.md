# Chispas

El cálculo web anterior se retiró de `web/model/`. La generación genérica de bases de datos se realiza desde `database_generator/`.

## Generación de bases genéricas

El pipeline genérico vive en `database_generator/` y escribe en `database_generator/themes.sqlite3` sin alterar la tabla antigua `themes` ni los datos existentes. `topics` representa los temas; `instances` contiene sus instancias y puntuación; `categories` y `category_relations` organizan categorías y jerarquías; `instance_categories` permite asignar una instancia a varias categorías.

Instala el requisito Python con `python3 -m pip install -r database_generator/requirements.txt`. Después ejecuta `node database_generator/generate_general_database.js "<tema>"`. `--max-instances <n>` limita cuántas candidatas de Wikidata se puntúan y guardan, no cuántas se consultan ni cuántas se revisan para seleccionar anclas. El verificador de definiciones no excluye instancias: solo permite usar como anclas de cuota aquellas palabras cuya definición principal contiene alguna palabra clave del tema. Si no se indican `--related-words`, el proceso obtiene palabras relacionadas con WordNet. `--instances "instancia1,instancia2"` es opcional; también se comprueban como posibles anclas. Se guarda un único valor `score` por palabra: su frecuencia temática (`quota × frecuencia absoluta`) dividida entre la suma de las frecuencias temáticas de las instancias guardadas. Los términos de una sola palabra usan `wordfreq`; los términos con varias palabras consultan Google Books Ngrams. El proceso requiere Node.js 18+.

La interfaz web evalúa una respuesta de color buscando su coincidencia exacta en `database_generator/themes.sqlite3`. Muestra el percentil de ingenio: cuanto menor sea la frecuencia temática guardada, mayor será el percentil. Iníciala con `python3 web/server.py` y abre `http://127.0.0.1:8000`.