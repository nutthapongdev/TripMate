import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { handler } from './api/tripmate.js';

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/pickers.js': ['pickers.js', 'text/javascript; charset=utf-8'],
  '/maps.js': ['maps.js', 'text/javascript; charset=utf-8'],
  '/model.js': ['model.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};

const port = Number(process.env.PORT || 3000);
createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/api/tripmate') {
    try {
      const request = new Request(new URL(req.url, 'http://' + req.headers.host), {
        method: req.method, headers: req.headers,
        ...(req.method !== 'GET' && req.method !== 'HEAD' &&
          { body: Readable.toWeb(req), duplex: 'half' }),
      });
      const response = await handler(request);
      const headers = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(response.status, headers).end(await response.text());
    } catch {
      res.writeHead(500).end();
    }
    return;
  }
  const asset = assets[pathname];
  if (!asset) { res.writeHead(404).end(); return; }
  try {
    const content = await readFile(new URL('./public/' + asset[0], import.meta.url));
    res.writeHead(200, { 'Content-Type': asset[1] }).end(content);
  } catch {
    res.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('TripMate is running at http://localhost:' + port));
