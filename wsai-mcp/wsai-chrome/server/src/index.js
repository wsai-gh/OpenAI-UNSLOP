import http from 'node:http';
import { HOST, PORT, loadOrCreateToken } from './config.js';
import { WsHub } from './ws-hub.js';
import { createHttpHandler } from './http-api.js';
import { listTools, SERVER_VERSION } from './tools.js';

loadOrCreateToken();
const hub = new WsHub({ serverVersion: SERVER_VERSION, tools: listTools() });
const handler = createHttpHandler(hub);

const server = http.createServer(handler);
hub.attach(server);

server.listen(PORT, HOST, () => {
  console.log(
    JSON.stringify({
      ts: Date.now(),
      level: 'info',
      msg: 'wsai_server_listening',
      host: HOST,
      port: PORT,
      health: `http://${HOST}:${PORT}/health`,
      auth: 'paired loopback bridge',
      multiExtension: true,
    }),
  );
  console.log(`WSAI ready — http://${HOST}:${PORT}`);
  console.log(`Console:  http://${HOST}:${PORT}/`);
  console.log(`Pair your extension using npm run token. Loopback connections only.`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} deja pris. Tue l'ancien process ou WSAI_PORT=autre.`);
    process.exit(1);
  }
  throw err;
});
