import { Pool } from 'pg';
import { ProfileRequest, ProfilePoint, ProfileResult } from '../types';

export class ElevationService {
  private pool: Pool | null = null;
  private useMockData: boolean = true;

  constructor(config?: { host?: string; port?: number; database?: string; user?: string; password?: string }) {
    if (config?.host) {
      this.pool = new Pool({
        host: config.host,
        port: config.port || 5432,
        database: config.database,
        user: config.user,
        password: config.password
      });
      this.useMockData = false;
    }
  }

  async getElevation(lon: number, lat: number): Promise<number> {
    if (this.useMockData) {
      return this.getMockElevation(lon, lat);
    }

    if (!this.pool) {
      throw new Error('Database not connected');
    }

    const query = `
      SELECT ST_Value(rast, ST_SetSRID(ST_MakePoint($1, $2), 4326)) as elevation
      FROM dem_data
      WHERE ST_Intersects(rast, ST_SetSRID(ST_MakePoint($1, $2), 4326))
      LIMIT 1;
    `;

    const result = await this.pool.query(query, [lon, lat]);
    return result.rows[0]?.elevation ?? 0;
  }

  async getElevationBatch(points: Array<{ lon: number; lat: number }>): Promise<number[]> {
    if (this.useMockData) {
      return points.map(p => this.getMockElevation(p.lon, p.lat));
    }

    if (!this.pool) {
      throw new Error('Database not connected');
    }

    const values = points.map((p, i) => `($${i * 2 + 1}, $${i * 2 + 2}, ${i}::integer)`).join(',');
    const params = points.flatMap(p => [p.lon, p.lat]);

    const query = `
      SELECT DISTINCT ON (idx)
        idx,
        COALESCE(ST_Value(rast, ST_SetSRID(ST_MakePoint(lon, lat), 4326)), 0) as elevation
      FROM (
        SELECT 
          lon,
          lat,
          idx
        FROM (VALUES ${values}) as v(lon, lat, idx)
      ) as points
      LEFT JOIN dem_data ON ST_Intersects(rast, ST_SetSRID(ST_MakePoint(lon, lat), 4326))
      ORDER BY idx, rid;
    `;

    const result = await this.pool.query(query, params);
    const elevations: number[] = new Array(points.length).fill(0);
    
    for (const row of result.rows) {
      elevations[row.idx] = row.elevation ?? 0;
    }

    return elevations;
  }

  private getMockElevation(lon: number, lat: number): number {
    const noise = Math.sin(lon * 0.1) * Math.cos(lat * 0.1) * 500 +
      Math.sin(lon * 0.05 + 1) * Math.cos(lat * 0.05 + 1) * 300 +
      Math.sin(lon * 0.02) * Math.cos(lat * 0.02) * 800 +
      Math.sin((lon + lat) * 0.01) * 200;
    return Math.max(0, Math.round(noise * 10) / 10);
  }

  async *getProfileStream(request: ProfileRequest): AsyncGenerator<
    { type: 'point'; data: ProfilePoint } |
    { type: 'complete'; data: { minElevation: number; maxElevation: number; totalDistance: number; maxSlopeAngle: number } } |
    { type: 'error'; message: string }
  > {
    try {
      const samplePoints = this.interpolateProfilePoints(request);
      const elevations = await this.getElevationBatch(samplePoints.map(p => ({ lon: p.lon, lat: p.lat })));

      const DISTANCE_EPSILON = 0.01;
      const seenDistances = new Map<number, ProfilePoint>();

      let minElevation = Infinity;
      let maxElevation = -Infinity;
      let totalDistance = 0;
      let maxSlopeAngle = 0;

      for (let i = 0; i < samplePoints.length; i++) {
        const point = samplePoints[i];
        const elevation = elevations[i];
        const prevElevation = i > 0 ? elevations[i - 1] : elevation;

        if (i > 0) {
          totalDistance += this.haversineDistance(samplePoints[i - 1], point);
        }

        const distanceKey = Math.round(totalDistance / DISTANCE_EPSILON) * DISTANCE_EPSILON;

        if (seenDistances.has(distanceKey)) {
          continue;
        }

        minElevation = Math.min(minElevation, elevation);
        maxElevation = Math.max(maxElevation, elevation);

        let slope = 0;
        let slopeAngle = 0;
        
        if (i > 0) {
          const segmentDistance = this.haversineDistance(samplePoints[i - 1], point);
          if (segmentDistance > 0) {
            const elevationChange = elevation - prevElevation;
            slope = elevationChange / segmentDistance;
            slopeAngle = Math.atan(slope) * (180 / Math.PI);
            maxSlopeAngle = Math.max(maxSlopeAngle, Math.abs(slopeAngle));
          }
        }

        const profilePoint: ProfilePoint = {
          lon: point.lon,
          lat: point.lat,
          elevation,
          distance: totalDistance,
          index: i,
          slope,
          slopeAngle
        };

        seenDistances.set(distanceKey, profilePoint);

        yield {
          type: 'point',
          data: profilePoint
        };

        await new Promise(resolve => setTimeout(resolve, 1));
      }

      yield {
        type: 'complete',
        data: {
          minElevation,
          maxElevation,
          totalDistance,
          maxSlopeAngle
        }
      };
    } catch (error) {
      yield {
        type: 'error',
        message: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  private interpolateProfilePoints(request: ProfileRequest): Array<{ lon: number; lat: number }> {
    const { points, sampleDistance = 10 } = request;
    if (points.length < 2) return points;

    const result: Array<{ lon: number; lat: number }> = [];

    for (let i = 0; i < points.length - 1; i++) {
      const start = points[i];
      const end = points[i + 1];

      const segmentDistance = this.haversineDistance(start, end);
      const steps = Math.max(1, Math.ceil(segmentDistance / sampleDistance));

      for (let j = 0; j < steps; j++) {
        const t = j / steps;
        result.push({
          lon: start.lon + (end.lon - start.lon) * t,
          lat: start.lat + (end.lat - start.lat) * t
        });
      }
    }

    result.push(points[points.length - 1]);

    return result;
  }

  private haversineDistance(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
    const R = 6371000;
    const phi1 = (a.lat * Math.PI) / 180;
    const phi2 = (b.lat * Math.PI) / 180;
    const deltaPhi = ((b.lat - a.lat) * Math.PI) / 180;
    const deltaLambda = ((b.lon - a.lon) * Math.PI) / 180;

    const aa = Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
      Math.cos(phi1) * Math.cos(phi2) *
      Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);

    const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));

    return R * c;
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
    }
  }
}

export const elevationService = new ElevationService();
