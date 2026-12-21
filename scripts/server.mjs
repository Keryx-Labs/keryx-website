import { createServer } from 'node:http';
import sirv from 'sirv';

export function serve(port = 0) {
  const server = createServer(sirv('dist', { dev: true, etag: false }));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () =>
      resolve({
        server,
        url: 'http://127.0.0.1:' + server.address().port,
      }),
    );
  });
}
