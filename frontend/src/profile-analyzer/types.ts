export interface WGS84Point {
  lon: number;
  lat: number;
}

export interface ProfilePoint {
  lon: number;
  lat: number;
  elevation: number;
  distance: number;
  index: number;
  slope?: number;
  slopeAngle?: number;
}

export interface ProfileRequest {
  points: WGS84Point[];
  resolution?: number;
  sampleDistance?: number;
}

export interface ProfileResult {
  id: string;
  points: ProfilePoint[];
  minElevation: number;
  maxElevation: number;
  totalDistance: number;
  maxSlopeAngle: number;
  status: 'loading' | 'streaming' | 'complete' | 'error';
}

export interface ProfileLine {
  id: string;
  start: WGS84Point;
  end: WGS84Point;
  waypoints: WGS84Point[];
}

export interface ProfileChartConfig {
  width: number;
  height: number;
  margin: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  showGrid: boolean;
  showPoints: boolean;
  color: string;
  backgroundColor: string;
}
