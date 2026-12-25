# Chispas

Aplicación local organizada en Model, View y Controller. Abre `web/index.html` en el navegador; no necesita servidor ni API propia. Las mediciones consultan directamente Wikipedia y requieren conexión a Internet.

- `web/model/category_hierarchy.js`: macrocategorías y sus microcategorías ConceptNet manuales.
- `web/model/zipf.js`: frecuencias Zipf usadas para estimar la frecuencia absoluta de palabras y subcategorías.
- `web/model/model.js`: carga de jerarquías, frecuencias y normalización de palabras.
- `web/model/model_frequency.js`: búsquedas en ConceptNet y Wikipedia, clasificación recursiva y puntuación.
- `web/model/model_frequency.js`: consultas a Wikipedia, análisis contextual, muestreo y puntuación.
- `web/view.js`: renderizado y eventos del DOM.
- `web/controller.js`: coordinación entre modelo y vista.

Cada medición combina la frecuencia lineal de `wordfreq` con la proporción de usos contextualizados en hasta 100 resultados de Wikipedia. `tema.py` consulta Wikidata para validar pertenencia a una categoría y obtener ejemplos para la muestra. El denominador se estima con una muestra aleatoria de hasta 100 palabras de la categoría; sus proporciones contextuales se guardan en `localStorage` del navegador. La respuesta muestra su aporte porcentual a esa suma aproximada, sin consultar ni mostrar el total absoluto de Wikipedia.