import json
import mimetypes
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlsplit


WEB_ROOT = Path(__file__).resolve().parent
DATABASE_PATH = WEB_ROOT.parent / "database_generator" / "themes.sqlite3"
TOPIC_NAME = "colores"
STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/style.css": "style.css",
    "/model.js": "model.js",
    "/view.js": "view.js",
    "/controller.js": "controller.js",
}


class ChispasHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        request_path = urlsplit(self.path).path
        if request_path == "/api/colors":
            self.send_colors()
            return

        filename = STATIC_FILES.get(request_path)
        if filename is None:
            self.send_error(404, "No encontrado")
            return

        file_path = WEB_ROOT / filename
        try:
            content = file_path.read_bytes()
        except OSError as error:
            self.log_error("No se pudo leer %s: %s", file_path, error)
            self.send_error(500, "No se pudo leer el archivo de la interfaz")
            return

        content_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def send_colors(self):
        database_uri = f"file:{quote(str(DATABASE_PATH))}?mode=ro"
        try:
            with sqlite3.connect(database_uri, uri=True) as connection:
                topic = connection.execute(
                    "SELECT id FROM topics WHERE name = ?",
                    (TOPIC_NAME,),
                ).fetchone()
                if topic is None:
                    raise RuntimeError(f"No existe el tema {TOPIC_NAME!r} en la base de datos.")
                rows = connection.execute(
                    """
                    SELECT name, score
                    FROM instances
                    WHERE topic_id = ?
                    ORDER BY score DESC, name COLLATE NOCASE
                    """,
                    (topic[0],),
                ).fetchall()
        except (sqlite3.Error, OSError, RuntimeError) as error:
            self.log_error("No se pudo consultar la base de colores: %s", error)
            self.send_json(500, {"error": "No se pudo leer el tema colores de la base de datos."})
            return

        self.send_json(200, {
            "topic": TOPIC_NAME,
            "colors": [{"name": name, "score": score} for name, score in rows],
        })

    def send_json(self, status, payload):
        content = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)


if __name__ == "__main__":
    address = ("127.0.0.1", 8000)
    with ThreadingHTTPServer(address, ChispasHandler) as server:
        print(f"Interfaz de colores disponible en http://{address[0]}:{address[1]}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nServidor detenido.", file=sys.stderr)
