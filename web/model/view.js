// explorar_wordnet.js
// Uso: node explorar_wordnet.js  → abre http://localhost:3000
// Requiere: Node 18+ y Python con wn + omw-en:2.0 + omw-es:2.0

const http = require("http");
const { execFileSync } = require("child_process");
const url = require("url");

const PUERTO = 3000;
const COMANDO_PYTHON = process.platform === "win32" ? "python" : "python3";

// ---------- Scripts Python ----------

const scriptRaices = `
import json
import wn

en = wn.Wordnet("omw-en:2.0")
es = wn.Wordnet("omw-es:2.0")

categorias_raiz = [
    "act", "animal", "artifact", "attribute", "body",
    "cognition", "communication", "event", "feeling", "food",
    "group", "location", "motive", "natural_object", "natural_phenomenon",
    "person", "plant", "possession", "process", "quantity",
    "relation", "shape", "state", "substance", "time"
]

def nombre_es(synset):
    if synset.ili is not None:
        ili = synset.ili.id if hasattr(synset.ili, "id") else synset.ili
        synsets_es = es.synsets(ili=ili)
        if synsets_es:
            palabras = [w.lemma().replace("_", " ").lower() for w in synsets_es[0].words()]
            if palabras:
                return palabras[0]
    palabras = [w.lemma().replace("_", " ").lower() for w in synset.words()]
    return palabras[0] if palabras else synset.id

raices = []
for cat in categorias_raiz:
    synsets_en = en.synsets(cat, pos="n")
    if not synsets_en:
        synsets_en = en.synsets(cat.replace("_", " "), pos="n")
    if not synsets_en:
        continue
    s = synsets_en[0]
    raices.append({"id": s.id, "nombre": nombre_es(s)})

print(json.dumps(raices, ensure_ascii=False))
`;

const scriptHijos = `
import json, sys
import wn

en = wn.Wordnet("omw-en:2.0")
es = wn.Wordnet("omw-es:2.0")

def nombre_es(synset):
    if synset.ili is not None:
        ili = synset.ili.id if hasattr(synset.ili, "id") else synset.ili
        synsets_es = es.synsets(ili=ili)
        if synsets_es:
            palabras = [w.lemma().replace("_", " ").lower() for w in synsets_es[0].words()]
            if palabras:
                return palabras[0]
    palabras = [w.lemma().replace("_", " ").lower() for w in synset.words()]
    return palabras[0] if palabras else synset.id

synset_id = sys.argv[1]
synset = en.synset(synset_id)

hijos = []
vistos = set()
for tipo in ("hyponym", "instance_hyponym"):
    for hipo in synset.relations().get(tipo, []):
        if hipo.id in vistos:
            continue
        vistos.add(hipo.id)
        hijos.append({"id": hipo.id, "nombre": nombre_es(hipo)})

print(json.dumps(hijos, ensure_ascii=False))
`;

const scriptEjemplos = `
import json, sys
import wn

en = wn.Wordnet("omw-en:2.0")
es = wn.Wordnet("omw-es:2.0")

synset_id = sys.argv[1]
limite = int(sys.argv[2]) if len(sys.argv) > 2 else 10

synset = en.synset(synset_id)

# Reunir palabras en español del synset y de sus hipónimos (hasta 2 niveles)
palabras = set()

def recoger(s, profundidad):
    if profundidad > 2:
        return
    if s.ili is not None:
        ili = s.ili.id if hasattr(s.ili, "id") else s.ili
        for s_es in es.synsets(ili=ili):
            for w in s_es.words():
                lema = w.lemma().replace("_", " ").lower()
                if lema.isalpha() and lema.islower():
                    palabras.add(lema)
    for tipo in ("hyponym", "instance_hyponym"):
        for h in s.relations().get(tipo, []):
            recoger(h, profundidad + 1)

recoger(synset, 0)

# Ordenar por frecuencia si wordfreq está disponible
try:
    from wordfreq import zipf_frequency
    ordenadas = sorted(palabras, key=lambda p: zipf_frequency(p, "es"), reverse=True)
except Exception:
    ordenadas = sorted(palabras)

print(json.dumps(ordenadas[:limite], ensure_ascii=False))
`;

// ---------- Ejecución de Python ----------

function ejecutarPython(script, argumentos) {
  return execFileSync(COMANDO_PYTHON, ["-c", script, ...(argumentos || [])], {
    maxBuffer: 50 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  }).toString();
}

// ---------- HTML ----------

const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Explorador de WordNet</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; }
  h1 { font-size: 1.2rem; }
  ul { list-style: none; padding-left: 1.2rem; }
  li { margin: 0.15rem 0; }
  .nodo { cursor: pointer; user-select: none; }
  .nodo::before { content: "▸ "; color: #888; }
  .nodo.abierto::before { content: "▾ "; }
  .nodo.hoja::before { content: "• "; color: #aaa; cursor: default; }
  .nodo.seleccionado { background: #fff3c4; border-radius: 3px; }
  .hijos { display: none; }
  .abierto + .hijos { display: block; }
  .cargando { color: #888; font-style: italic; }

  #botonEjemplos {
    position: fixed; bottom: 1.5rem; right: 1.5rem;
    padding: 0.6rem 1rem; font-size: 0.9rem;
    background: #2b6cb0; color: white; border: none; border-radius: 6px;
    cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,0.2);
  }
  #botonEjemplos:disabled { background: #a0aec0; cursor: not-allowed; }

  #fondoPopup {
    position: fixed; inset: 0; background: rgba(0,0,0,0.35);
    display: none; align-items: center; justify-content: center;
  }
  #fondoPopup.visible { display: flex; }
  #popup {
    background: white; padding: 1.2rem 1.5rem; border-radius: 8px;
    min-width: 260px; max-width: 480px; max-height: 70vh; overflow: auto;
    box-shadow: 0 6px 24px rgba(0,0,0,0.25);
  }
  #popup h2 { font-size: 1rem; margin: 0 0 0.6rem; }
  #popup ul { padding-left: 1.2rem; list-style: disc; }
  #popup .cerrar {
    margin-top: 1rem; padding: 0.4rem 0.8rem;
    background: #e2e8f0; border: none; border-radius: 4px; cursor: pointer;
  }
</style>
</head>
<body>
<h1>Explorador de WordNet</h1>
<ul id="raiz"><li class="cargando">Cargando raíces…</li></ul>

<button id="botonEjemplos" disabled>Ejemplos de la última categoría</button>

<div id="fondoPopup">
  <div id="popup">
    <h2 id="popupTitulo"></h2>
    <div id="popupContenido"></div>
    <button class="cerrar" id="cerrarPopup">Cerrar</button>
  </div>
</div>

<script>
const raizEl = document.getElementById("raiz");
const botonEjemplos = document.getElementById("botonEjemplos");
const fondoPopup = document.getElementById("fondoPopup");
const popupTitulo = document.getElementById("popupTitulo");
const popupContenido = document.getElementById("popupContenido");
const cerrarPopup = document.getElementById("cerrarPopup");

let ultimaCategoria = null; // {id, nombre}

async function cargarHijos(synsetId) {
  const resp = await fetch("/hijos?synset_id=" + encodeURIComponent(synsetId));
  return resp.json();
}

function seleccionarNodo(span, id, nombre) {
  document.querySelectorAll(".nodo.seleccionado").forEach(el => el.classList.remove("seleccionado"));
  span.classList.add("seleccionado");
  ultimaCategoria = { id, nombre };
  botonEjemplos.disabled = false;
  botonEjemplos.textContent = "Ejemplos de: " + nombre;
}

function crearNodo(id, nombre) {
  const li = document.createElement("li");
  const span = document.createElement("span");
  span.textContent = nombre;
  span.className = "nodo";
  li.appendChild(span);

  let hijosCargados = false;
  let abierto = false;
  const ulHijos = document.createElement("ul");
  ulHijos.className = "hijos";
  li.appendChild(ulHijos);

  span.addEventListener("click", async (ev) => {
    ev.stopPropagation();
    seleccionarNodo(span, id, nombre);

    if (!hijosCargados) {
      hijosCargados = true;
      span.classList.add("cargando");
      try {
        const hijos = await cargarHijos(id);
        if (hijos.length === 0) {
          span.classList.remove("cargando");
          span.classList.add("hoja");
        } else {
          for (const h of hijos) {
            ulHijos.appendChild(crearNodo(h.id, h.nombre));
          }
          span.classList.remove("cargando");
        }
      } catch (e) {
        console.error(e);
        span.textContent = nombre + " (error)";
        return;
      }
    }
    abierto = !abierto;
    span.classList.toggle("abierto", abierto);
  });

  return li;
}

async function abrirPopupEjemplos() {
  if (!ultimaCategoria) return;
  popupTitulo.textContent = "Ejemplos de: " + ultimaCategoria.nombre;
  popupContenido.innerHTML = "<p class='cargando'>Cargando…</p>";
  fondoPopup.classList.add("visible");

  try {
    const resp = await fetch(
      "/ejemplos?synset_id=" + encodeURIComponent(ultimaCategoria.id) + "&limite=10"
    );
    const ejemplos = await resp.json();
    if (ejemplos.length === 0) {
      popupContenido.innerHTML = "<p>Sin ejemplos en español para esta categoría.</p>";
    } else {
      const ul = document.createElement("ul");
      for (const p of ejemplos) {
        const li = document.createElement("li");
        li.textContent = p;
        ul.appendChild(li);
      }
      popupContenido.innerHTML = "";
      popupContenido.appendChild(ul);
    }
  } catch (e) {
    popupContenido.innerHTML = "<p>Error al cargar ejemplos.</p>";
  }
}

botonEjemplos.addEventListener("click", abrirPopupEjemplos);
cerrarPopup.addEventListener("click", () => fondoPopup.classList.remove("visible"));
fondoPopup.addEventListener("click", (ev) => {
  if (ev.target === fondoPopup) fondoPopup.classList.remove("visible");
});

(async () => {
  const resp = await fetch("/raices");
  const raices = await resp.json();
  raizEl.innerHTML = "";
  for (const r of raices) {
    raizEl.appendChild(crearNodo(r.id, r.nombre));
  }
})();
</script>
</body>
</html>`;

// ---------- Servidor ----------

const servidor = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);

  if (parsed.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }

  if (parsed.pathname === "/raices") {
    try {
      const salida = ejecutarPython(scriptRaices);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(salida);
    } catch (e) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Error: " + e.message);
    }
    return;
  }

  if (parsed.pathname === "/hijos") {
    const synsetId = parsed.query.synset_id;
    if (!synsetId) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Falta synset_id");
      return;
    }
    try {
      const salida = ejecutarPython(scriptHijos, [synsetId]);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(salida);
    } catch (e) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Error: " + e.message);
    }
    return;
  }

  if (parsed.pathname === "/ejemplos") {
    const synsetId = parsed.query.synset_id;
    const limite = parsed.query.limite || "10";
    if (!synsetId) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Falta synset_id");
      return;
    }
    try {
      const salida = ejecutarPython(scriptEjemplos, [synsetId, String(limite)]);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(salida);
    } catch (e) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Error: " + e.message);
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("No encontrado");
});

servidor.listen(PUERTO, () => {
  console.log("Servidor en http://localhost:" + PUERTO);
  console.log("Abre esa URL en tu navegador. Ctrl+C para parar.");
});