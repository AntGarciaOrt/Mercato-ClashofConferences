#!/usr/bin/env python3
"""Servidor local para Mercato de fichajes.

Sirve la página, los recursos de css/, js/ y media/, y guarda los datos en
json/mercato.json (carpeta json, junto a este archivo) cada vez que cambias algo.
Solo usa la biblioteca estándar de Python.

Uso:  python servidor.py        (o python3 servidor.py)
      python servidor.py 8080   (otro puerto)
"""
import json, os, sys, threading, time, traceback, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
JSON_DIR = os.path.join(ROOT, 'json')
DATA = os.path.join(JSON_DIR, 'mercato.json')
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('PORT', 8000))
MAX_BYTES = 50 * 1024 * 1024
LOCK = threading.Lock()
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
    '/media/teams/br.webp': (os.path.join('media', 'teams', 'br.webp'), 'image/webp'),
    '/media/teams/cpg.webp': (os.path.join('media', 'teams', 'cpg.webp'), 'image/webp'),
    '/media/teams/ery.webp': (os.path.join('media', 'teams', 'ery.webp'), 'image/webp'),
    '/media/teams/gaj.webp': (os.path.join('media', 'teams', 'gaj.webp'), 'image/webp'),
    '/media/teams/kpt.webp': (os.path.join('media', 'teams', 'kpt.webp'), 'image/webp'),
    '/media/teams/mau.webp': (os.path.join('media', 'teams', 'mau.webp'), 'image/webp'),
    '/media/teams/ngly.webp': (os.path.join('media', 'teams', 'ngly.webp'), 'image/webp'),
    '/media/teams/nu.webp': (os.path.join('media', 'teams', 'nu.webp'), 'image/webp'),
    '/media/teams/psp.webp': (os.path.join('media', 'teams', 'psp.webp'), 'image/webp'),
    '/media/teams/qsq.webp': (os.path.join('media', 'teams', 'qsq.webp'), 'image/webp'),
    '/media/teams/tm.webp': (os.path.join('media', 'teams', 'tm.webp'), 'image/webp'),
    '/media/teams/tmp.webp': (os.path.join('media', 'teams', 'tmp.webp'), 'image/webp'),
    '/media/teams/fkt.webp': (os.path.join('media', 'teams', 'fkt.webp'), 'image/webp'),
    '/media/teams/FNX.webp': (os.path.join('media', 'teams', 'FNX.webp'), 'image/webp'),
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
        import ctypes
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
        if self.path.split('?', 1)[0] != '/api/data':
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
            teams = obj.get('teams') if isinstance(obj, dict) else obj
            if not isinstance(teams, list):
                raise ValueError
        except Exception:
            return self._send(400, b'JSON no valido')
        try:
            with LOCK:
                os.makedirs(JSON_DIR, exist_ok=True)
                tmp = DATA + '.tmp'
                with open(tmp, 'wb') as f:
                    f.write(raw)
                    f.flush()
                    os.fsync(f.fileno())
                if os.path.exists(DATA):
                    try:
                        with open(DATA, 'rb') as a, open(DATA + '.bak', 'wb') as b:
                            b.write(a.read())
                    except OSError:
                        pass
                for intento in range(15):          # OneDrive o el antivirus pueden bloquear el archivo un instante
                    try:
                        os.replace(tmp, DATA)
                        break
                    except PermissionError:
                        if intento == 14:
                            raise
                        time.sleep(0.2)
        except Exception as e:
            log_error('no se pudo guardar mercato.json: %r' % (e,))
            return self._send(500, b'No se pudo escribir el archivo')
        log('Guardado (%d KB)' % (len(raw) // 1024))
        self._send(200, b'ok')


def main():
    sin_quickedit()
    os.makedirs(JSON_DIR, exist_ok=True)
    # Cualquier .json o .bak suelto junto a este archivo se mueve a la carpeta json
    for name in sorted(os.listdir(ROOT)):
        src = os.path.join(ROOT, name)
        if os.path.isfile(src) and (name.endswith('.json') or name.endswith('.bak')):
            if name == 'mercato_json.bak':
                name = 'mercato.json.bak'          # nombre que a veces deja la descarga
            dst = os.path.join(JSON_DIR, name)
            if not os.path.exists(dst):
                os.replace(src, dst)
                print('Movido a json/: ' + name)
    try:
        srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    except OSError:
        sys.exit('El puerto %d está ocupado. Prueba: python servidor.py 8080' % PORT)
    url = 'http://localhost:%d/' % PORT
    print('Mercato de fichajes en %s' % url)
    print('Datos en %s' % DATA)
    print('Cierra esta ventana o pulsa Ctrl+C para parar.')
    threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    while True:                                    # si algo falla, el servidor se reanuda solo
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            break
        except Exception:
            log_error('el servidor tuvo un fallo y se reanuda:\n' + traceback.format_exc())
            time.sleep(1)


if __name__ == '__main__':
    main()
