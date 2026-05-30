import { WGS84Point, ProfilePoint, ProfileRequest, ProfileResult } from './types';

export class ProfileService {
  private baseUrl: string;
  private activeStreams: Map<string, ReadableStreamDefaultReader> = new Map();

  constructor(baseUrl: string = '/api') {
    this.baseUrl = baseUrl;
  }

  async requestProfile(
    request: ProfileRequest,
    onData?: (point: ProfilePoint) => void,
    onComplete?: (result: ProfileResult) => void,
    onError?: (error: Error) => void
  ): Promise<string> {
    const id = this.generateId();

    try {
      const response = await fetch(`${this.baseUrl}/elevation/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/x-ndjson'
        },
        body: JSON.stringify(request)
      });

      if (!response.ok) {
        throw new Error(`Profile request failed: ${response.status}`);
      }

      if (!response.body) {
        throw new Error('No response body');
      }

      const reader = response.body.getReader();
      this.activeStreams.set(id, reader);

      this.processStream(id, reader, onData, onComplete, onError);

      return id;
    } catch (e) {
      onError?.(e as Error);
      throw e;
    }
  }

  private async processStream(
    id: string,
    reader: ReadableStreamDefaultReader<Uint8Array>,
    onData?: (point: ProfilePoint) => void,
    onComplete?: (result: ProfileResult) => void,
    onError?: (error: Error) => void
  ): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = '';
    const allPoints: ProfilePoint[] = [];

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.trim()) continue;

          try {
            const data = JSON.parse(line);

            if (data.type === 'point') {
              const point: ProfilePoint = {
                lon: data.lon,
                lat: data.lat,
                elevation: data.elevation,
                distance: data.distance,
                index: data.index,
                slope: data.slope,
                slopeAngle: data.slopeAngle
              };
              allPoints.push(point);
              onData?.(point);
            } else if (data.type === 'complete') {
              const result: ProfileResult = {
                id,
                points: allPoints,
                minElevation: data.minElevation,
                maxElevation: data.maxElevation,
                totalDistance: data.totalDistance,
                maxSlopeAngle: data.maxSlopeAngle || 0,
                status: 'complete'
              };
              onComplete?.(result);
              return;
            } else if (data.type === 'error') {
              throw new Error(data.message || 'Profile error');
            }
          } catch (e) {
            console.warn('Failed to parse profile line:', line, e);
          }
        }
      }

      if (allPoints.length > 0) {
        const result: ProfileResult = {
          id,
          points: allPoints,
          minElevation: Math.min(...allPoints.map(p => p.elevation)),
          maxElevation: Math.max(...allPoints.map(p => p.elevation)),
          totalDistance: allPoints.length > 0 ? allPoints[allPoints.length - 1].distance : 0,
          status: 'complete'
        };
        onComplete?.(result);
      }
    } catch (e) {
      onError?.(e as Error);
    } finally {
      this.activeStreams.delete(id);
    }
  }

  cancelRequest(id: string): void {
    const reader = this.activeStreams.get(id);
    if (reader) {
      reader.cancel();
      this.activeStreams.delete(id);
    }
  }

  cancelAll(): void {
    for (const reader of this.activeStreams.values()) {
      reader.cancel();
    }
    this.activeStreams.clear();
  }

  private generateId(): string {
    return `profile_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  interpolateLine(start: WGS84Point, end: WGS84Point, sampleDistance: number = 10): WGS84Point[] {
    const points: WGS84Point[] = [];
    const totalDistance = this.haversineDistance(start, end);
    const steps = Math.max(2, Math.ceil(totalDistance / sampleDistance));

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      points.push({
        lon: start.lon + (end.lon - start.lon) * t,
        lat: start.lat + (end.lat - start.lat) * t
      });
    }

    return points;
  }

  private haversineDistance(a: WGS84Point, b: WGS84Point): number {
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
}
