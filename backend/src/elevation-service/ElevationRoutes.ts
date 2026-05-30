import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { elevationService } from './ElevationService';
import { ProfileRequest } from '../types';

export function registerElevationRoutes(fastify: FastifyInstance): void {
  fastify.get('/elevation/:lon/:lat', async (
    request: FastifyRequest<{ Params: { lon: string; lat: string } }>,
    reply: FastifyReply
  ) => {
    try {
      const lon = parseFloat(request.params.lon);
      const lat = parseFloat(request.params.lat);

      if (isNaN(lon) || isNaN(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        reply.code(400).send({ error: 'Invalid coordinates' });
        return;
      }

      const elevation = await elevationService.getElevation(lon, lat);
      reply.send({ lon, lat, elevation });
    } catch (error) {
      reply.code(500).send({ error: 'Failed to get elevation' });
    }
  });

  fastify.post('/elevation/batch', async (
    request: FastifyRequest<{ Body: Array<{ lon: number; lat: number }> }>,
    reply: FastifyReply
  ) => {
    try {
      const points = request.body;

      if (!Array.isArray(points) || points.length === 0) {
        reply.code(400).send({ error: 'Invalid points array' });
        return;
      }

      if (points.length > 10000) {
        reply.code(400).send({ error: 'Too many points (max 10000)' });
        return;
      }

      const elevations = await elevationService.getElevationBatch(points);
      reply.send({
        points: points.map((p, i) => ({
          ...p,
          elevation: elevations[i]
        }))
      });
    } catch (error) {
      reply.code(500).send({ error: 'Failed to get elevations' });
    }
  });

  fastify.post('/elevation/profile', async (
    request: FastifyRequest<{ Body: ProfileRequest }>,
    reply: FastifyReply
  ) => {
    try {
      const profileRequest = request.body;

      if (!profileRequest.points || profileRequest.points.length < 2) {
        reply.code(400).send({ error: 'At least 2 points are required' });
        return;
      }

      const accept = request.headers.accept;
      const isStream = accept?.includes('application/x-ndjson') || accept?.includes('text/event-stream');

      if (isStream) {
        reply
          .header('Content-Type', 'application/x-ndjson')
          .header('Transfer-Encoding', 'chunked')
          .header('Cache-Control', 'no-cache');

        const stream = new (require('stream').Readable)({
          read() {}
        });

        reply.send(stream);

        (async () => {
          for await (const chunk of elevationService.getProfileStream(profileRequest)) {
            if (chunk.type === 'point') {
              stream.push(JSON.stringify({
                type: 'point',
                lon: chunk.data.lon,
                lat: chunk.data.lat,
                elevation: chunk.data.elevation,
                distance: chunk.data.distance,
                index: chunk.data.index
              }) + '\n');
            } else if (chunk.type === 'complete') {
              stream.push(JSON.stringify({
                type: 'complete',
                minElevation: chunk.data.minElevation,
                maxElevation: chunk.data.maxElevation,
                totalDistance: chunk.data.totalDistance
              }) + '\n');
              stream.push(null);
            } else if (chunk.type === 'error') {
              stream.push(JSON.stringify({
                type: 'error',
                message: chunk.data.message
              }) + '\n');
              stream.push(null);
            }
          }
        })();
      } else {
        const points: Array<{ lon: number; lat: number; elevation: number; distance: number; index: number }> = [];
        let minElevation = Infinity;
        let maxElevation = -Infinity;
        let totalDistance = 0;

        for await (const chunk of elevationService.getProfileStream(profileRequest)) {
          if (chunk.type === 'point') {
            points.push({
              lon: chunk.data.lon,
              lat: chunk.data.lat,
              elevation: chunk.data.elevation,
              distance: chunk.data.distance,
              index: chunk.data.index
            });
            minElevation = Math.min(minElevation, chunk.data.elevation);
            maxElevation = Math.max(maxElevation, chunk.data.elevation);
            totalDistance = chunk.data.distance;
          } else if (chunk.type === 'complete') {
            minElevation = chunk.data.minElevation;
            maxElevation = chunk.data.maxElevation;
            totalDistance = chunk.data.totalDistance;
          } else if (chunk.type === 'error') {
            throw new Error(chunk.message);
          }
        }

        reply.send({
          points,
          minElevation,
          maxElevation,
          totalDistance
        });
      }
    } catch (error) {
      reply.code(500).send({ error: 'Failed to generate profile' });
    }
  });
}
