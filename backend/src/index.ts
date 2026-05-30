import fastify from 'fastify';
import cors from '@fastify/cors';
import { TileServer } from './tile-server/TileServer';
import { registerElevationRoutes } from './elevation-service/ElevationRoutes';
import { compressionPool } from './compression-worker/CompressionPool';

const PORT = parseInt(process.env.PORT || '3000');
const HOST = process.env.HOST || '0.0.0.0';

async function main() {
  const server = fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info'
    },
    http2: process.env.HTTP2 === 'true',
    https: process.env.SSL === 'true' ? {
      key: process.env.SSL_KEY,
      cert: process.env.SSL_CERT
    } : undefined
  });

  await server.register(cors, {
    origin: process.env.CORS_ORIGIN || '*',
    credentials: true
  });

  const tileServer = new TileServer({
    maxLOD: parseInt(process.env.MAX_LOD || '16'),
    tileSize: parseInt(process.env.TILE_SIZE || '256')
  });

  await tileServer.init();

  server.register((fastify, _, done) => {
    tileServer.registerRoutes(fastify);
    registerElevationRoutes(fastify);
    done();
  }, { prefix: '/api' });

  server.get('/health', async (_, reply) => {
    reply.send({
      status: 'ok',
      timestamp: new Date().toISOString(),
      tileCacheSize: tileServer.getCacheSize(),
      compressionPoolSize: compressionPool.getThreadsCount(),
      compressionQueueSize: compressionPool.getQueueSize()
    });
  });

  try {
    await server.listen({ port: PORT, host: HOST });
    console.log(`Server listening on ${process.env.HTTP2 === 'true' ? 'http2' : 'http'}://${HOST}:${PORT}`);
    console.log(`API endpoint: http${process.env.HTTP2 === 'true' ? '2' : ''}://${HOST}:${PORT}/api`);
    console.log(`Health check: http://${HOST}:${PORT}/health`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }

  const shutdown = async () => {
    console.log('Shutting down gracefully...');
    await compressionPool.destroy();
    await server.close();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
