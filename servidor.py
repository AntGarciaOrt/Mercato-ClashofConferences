#!/usr/bin/env python3
"""Servidor local para Mercato de fichajes.

Sirve la página y recursos, expone los snapshots JSON y guarda el mercato y el
catálogo común de jugadores mediante sus API.
Solo usa la biblioteca estándar de Python.

Uso:  python servidor.py        (o python3 servidor.py)
      python servidor.py 8080   (otro puerto)
"""
import ctypes
import json
import os
import re
import sys
import threading
import time
import unicodedata
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
JSON_DIR = os.path.join(ROOT, 'json')
DATA = os.path.join(JSON_DIR, 'mercato.json')
PLAYERS = os.path.join(JSON_DIR, 'players.json')
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('PORT', 8000))
MAX_BYTES = 50 * 1024 * 1024
MAX_SLOTS = 9
LOCK = threading.Lock()
READ_ONLY_JSON = {
    '/api/players': 'players.json',
    '/api/split': 'split_otoño26.json',
}
FILES = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/css/styles.css': (os.path.join('css', 'styles.css'), 'text/css; charset=utf-8'),
    '/js/app.js': (os.path.join('js', 'app.js'), 'text/javascript; charset=utf-8'),
    '/media/coc.webp': (os.path.join('media', 'coc.webp'), 'image/webp'),
    '/media/roles/top.webp': (os.path.join('media', 'roles', 'top.webp'), 'image/webp'),
    '/media/roles/jg.webp': (os.path.join('media', 'roles', 'jg.webp'), 'image/webp'),
    '/media/roles/mid.webp': (os.path.join('media', 'roles', 'mid.webp'), 'image/webp'),
    '/media/roles/adc.webp': (os.path.join('media', 'roles', 'adc.webp'), 'image/webp'),
    '/media/roles/sup.webp': (os.path.join('media', 'roles', 'sup.webp'), 'image/webp'),
}


def log(msg):
    print(time.strftime('%H:%M:%S') + '  ' + msg, flush=True)


def log_error(msg):
    log('ERROR: ' + msg)
    try:
        with open(os.path.join(ROOT, 'servidor.log'), 'a', encoding='utf-8') as f:
            f.write(time.strftime('%Y-%m-%d %H:%M:%S') + '  ' + msg + '\n')
    except OSError:
        pass


def sin_quickedit():
    """En Windows, hacer clic dentro de la ventana negra congela el programa.
    Esto desactiva ese comportamiento (el 'Modo Edición Rápida')."""
    if os.name != 'nt':
        return
    try:
        k = ctypes.windll.kernel32
        h = k.GetStdHandle(-10)                      # entrada estándar
        m = ctypes.c_uint32()
        if k.GetConsoleMode(h, ctypes.byref(m)):
            k.SetConsoleMode(h, (m.value | 0x0080) & ~0x0040)
    except Exception:
        pass


class Handler(BaseHTTPRequestHandler):
    server_version = 'Mercato/1.0'

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body=b'', ctype='text/plain; charset=utf-8'):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def _origin_ok(self):
        o = self.headers.get('Origin')
        return not o or o in ('http://127.0.0.1:%d' % PORT, 'http://localhost:%d' % PORT)

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path in READ_ONLY_JSON:
            name = READ_ONLY_JSON[path]
            try:
                with open(os.path.join(JSON_DIR, name), 'rb') as f:
                    return self._send(200, f.read(), 'application/json; charset=utf-8')
            except OSError:
                return self._send(404, b'No encuentro ' + name.encode('utf-8'))
        if path == '/api/data':
            with LOCK:
                if not os.path.exists(DATA):
                    return self._send(204)
                with open(DATA, 'rb') as f:
                    return self._send(200, f.read(), 'application/json; charset=utf-8')
        if path in FILES:
            name, ctype = FILES[path]
            try:
                with open(os.path.join(ROOT, name), 'rb') as f:
                    return self._send(200, f.read(), ctype)
            except OSError:
                return self._send(404, b'No encuentro ' + name.encode())
        self._send(404, b'No encontrado')

    do_HEAD = do_GET

    def do_PUT(self):
        path = self.path.split('?', 1)[0]
        if path == '/api/data':
            target = DATA
            kind = 'teams'
        elif path == '/api/players':
            target = PLAYERS
            kind = 'players'
        else:
            return self._send(404)
        if not self._origin_ok():
            return self._send(403, b'Origen no permitido')
        try:
            n = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            n = 0
        if n <= 0 or n > MAX_BYTES:
            return self._send(413, b'Tamano no valido')
        raw = self.rfile.read(n)
        try:
            obj = json.loads(raw.decode('utf-8'))
            if kind == 'teams':
                teams = obj.get('teams') if isinstance(obj, dict) else obj
                if not isinstance(teams, list):
                    raise ValueError
            else:
                catalog = obj.get('players') if isinstance(obj, dict) else None
                if not isinstance(obj, dict) or obj.get('version') != 1 or not isinstance(catalog, list):
                    raise ValueError
                seen_ids, seen_names = set(), {}
                for player in catalog:
                    if not isinstance(player, dict):
                        raise ValueError
                    player_id = player.get('id')
                    name = player.get('name')
                    aliases = player.get('aliases', [])
                    if (not isinstance(player_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,40}', player_id)
                            or player_id in seen_ids or not isinstance(name, str) or not name.strip()
                            or len(name) > 40 or not isinstance(aliases, list)):
                        raise ValueError
                    seen_ids.add(player_id)
                    for candidate in [name] + aliases:
                        if not isinstance(candidate, str) or not candidate.strip() or len(candidate) > 40:
                            raise ValueError
                        key = ''.join(
                            char for char in unicodedata.normalize('NFD', candidate.strip().lower())
                            if not unicodedata.category(char).startswith('M')
                        )
                        if not key:
                            raise ValueError
                        if key in seen_names and seen_names[key] != player_id:
                            raise ValueError
                        seen_names[key] = player_id
        except Exception:
            return self._send(400, b'JSON no valido')
        if kind == 'teams' and any(
            isinstance(team, dict)
            and isinstance(team.get('slots'), list)
            and any(
                isinstance(slot, dict) and str(slot.get('playerId') or slot.get('n') or '').strip()
                for slot in team['slots'][MAX_SLOTS:]
            )
            for team in teams
        ):
            return self._send(400, b'Maximo 9 cupos por equipo')
        try:
            with LOCK:
                os.makedirs(os.path.dirname(target), exist_ok=True)
                tmp = target + '.tmp'
                with open(tmp, 'wb') as f:
                    f.write(raw)
                    f.flush()
                    os.fsync(f.fileno())
                for intento in range(15):
                    try:
                        os.replace(tmp, target)
                        break
                    except PermissionError:
                        if intento == 14:
                            raise
                        time.sleep(0.2)
        except Exception as e:
            log_error('no se pudo guardar %s: %r' % (target, e))
            return self._send(500, b'No se pudo escribir el archivo')
        log('Guardado (%d KB)' % (len(raw) // 1024))
        self._send(200, b'ok')


def main():
    sin_quickedit()
    os.makedirs(JSON_DIR, exist_ok=True)
    try:
        srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    except OSError:
        sys.exit('El puerto %d está ocupado. Prueba: python servidor.py 8080' % PORT)
    url = 'http://localhost:%d/' % PORT
    print('Mercato de fichajes en %s' % url)
    print('Datos en %s' % DATA)
    print('Cierra esta ventana o pulsa Ctrl+C para parar.')
    threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
