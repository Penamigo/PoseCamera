import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.crt': 'application/x-x509-ca-cert',
  '.pem': 'application/x-x509-ca-cert',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function resolveContentType(filePath) {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

function isInsideDirectory(directory, filePath) {
  return filePath === directory || filePath.startsWith(`${directory}${path.sep}`);
}

function sendBytes(request, response, status, body, contentType) {
  response.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  // 浏览器询问证书大小时会发 HEAD 请求。
  response.end(request.method === 'HEAD' ? undefined : body);
}

function sendFile(request, response, filePath, status = 200) {
  response.writeHead(status, {
    'Content-Type': resolveContentType(filePath),
    'Content-Length': statSync(filePath).size,
    'Cache-Control': 'no-store',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(filePath).pipe(response);
}

/**
 * 一个只读的静态文件服务器，给测试页和自动化验证共用。
 * extraFiles 用来额外暴露几个不在网站目录里的文件，比如根证书。
 */
export function createStaticServer({ rootDirectory, certificate, extraFiles = {} }) {
  const requestHandler = (request, response) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendBytes(request, response, 405, 'Method Not Allowed', 'text/plain; charset=utf-8');
        return;
      }
      const { pathname } = new URL(request.url ?? '/', 'http://localhost');
      const extraFilePath = extraFiles[pathname];
      if (extraFilePath) {
        sendFile(request, response, extraFilePath);
        return;
      }
      const relativePath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1);
      const filePath = path.resolve(rootDirectory, relativePath);
      // 只允许访问网站目录里的文件，挡住 ../ 这种路径穿越。
      if (!isInsideDirectory(rootDirectory, filePath)) {
        sendBytes(request, response, 403, 'Forbidden', 'text/plain; charset=utf-8');
        return;
      }
      const isExistingFile = existsSync(filePath) && statSync(filePath).isFile();
      if (!isExistingFile) {
        sendBytes(request, response, 404, 'Not Found', 'text/plain; charset=utf-8');
        return;
      }
      sendFile(request, response, filePath);
    } catch {
      response.destroy();
    }
  };
  return certificate
    ? createHttpsServer(certificate, requestHandler)
    : createHttpServer(requestHandler);
}

/** 起服务并返回它实际监听的端口。端口传 0 表示随便挑一个空闲的。 */
export function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
}
