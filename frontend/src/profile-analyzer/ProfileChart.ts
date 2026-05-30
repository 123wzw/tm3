import { ProfilePoint, ProfileResult, ProfileChartConfig } from './types';

export interface SlopeColorStop {
  angle: number;
  color: string;
}

const DEFAULT_SLOPE_COLORS: SlopeColorStop[] = [
  { angle: 0, color: '#22c55e' },
  { angle: 15, color: '#84cc16' },
  { angle: 30, color: '#eab308' },
  { angle: 45, color: '#f97316' },
  { angle: 60, color: '#ef4444' },
  { angle: 90, color: '#7c3aed' }
];

export class ProfileChart {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private config: ProfileChartConfig & {
    showSlopeColors: boolean;
    showSlopeLegend: boolean;
    slopeColors: SlopeColorStop[];
  };
  private data: ProfilePoint[] = [];
  private minElevation: number = 0;
  private maxElevation: number = 1000;
  private totalDistance: number = 0;
  private maxSlopeAngle: number = 45;

  constructor(canvas: HTMLCanvasElement, config?: Partial<ProfileChartConfig> & {
    showSlopeColors?: boolean;
    showSlopeLegend?: boolean;
    slopeColors?: SlopeColorStop[];
  }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.config = {
      width: canvas.width,
      height: canvas.height,
      margin: { top: 20, right: 80, bottom: 60, left: 60 },
      showGrid: true,
      showPoints: false,
      color: '#3b82f6',
      backgroundColor: '#1e293b',
      showSlopeColors: true,
      showSlopeLegend: true,
      slopeColors: DEFAULT_SLOPE_COLORS,
      ...config
    };
  }

  setData(result: ProfileResult): void {
    this.data = result.points;
    this.minElevation = result.minElevation;
    this.maxElevation = result.maxElevation;
    this.totalDistance = result.totalDistance;
    this.maxSlopeAngle = result.maxSlopeAngle || 45;
    this.render();
  }

  addPoint(point: ProfilePoint): void {
    this.data.push(point);
    this.minElevation = Math.min(this.minElevation, point.elevation);
    this.maxElevation = Math.max(this.maxElevation, point.elevation);
    this.totalDistance = Math.max(this.totalDistance, point.distance);
    if (point.slopeAngle !== undefined) {
      this.maxSlopeAngle = Math.max(this.maxSlopeAngle, Math.abs(point.slopeAngle));
    }
    this.render();
  }

  clear(): void {
    this.data = [];
    this.minElevation = 0;
    this.maxElevation = 1000;
    this.totalDistance = 0;
    this.maxSlopeAngle = 45;
    this.render();
  }

  setConfig(config: Partial<ProfileChartConfig> & {
    showSlopeColors?: boolean;
    showSlopeLegend?: boolean;
    slopeColors?: SlopeColorStop[];
  }): void {
    this.config = { ...this.config, ...config };
    this.render();
  }

  private getSlopeColor(slopeAngle: number): string {
    const colors = this.config.slopeColors;
    const absAngle = Math.abs(slopeAngle);

    for (let i = 0; i < colors.length - 1; i++) {
      if (absAngle >= colors[i].angle && absAngle < colors[i + 1].angle) {
        const t = (absAngle - colors[i].angle) / (colors[i + 1].angle - colors[i].angle);
        return this.interpolateColor(colors[i].color, colors[i + 1].color, t);
      }
    }

    return absAngle >= colors[colors.length - 1].angle
      ? colors[colors.length - 1].color
      : colors[0].color;
  }

  private interpolateColor(color1: string, color2: string, t: number): string {
    const c1 = this.hexToRgb(color1);
    const c2 = this.hexToRgb(color2);
    
    const r = Math.round(c1.r + (c2.r - c1.r) * t);
    const g = Math.round(c1.g + (c2.g - c1.g) * t);
    const b = Math.round(c1.b + (c2.b - c1.b) * t);
    
    return `rgb(${r}, ${g}, ${b})`;
  }

  private hexToRgb(hex: string): { r: number; g: number; b: number } {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result
      ? {
          r: parseInt(result[1], 16),
          g: parseInt(result[2], 16),
          b: parseInt(result[3], 16)
        }
      : { r: 0, g: 0, b: 0 };
  }

  render(): void {
    const { width, height, margin, backgroundColor } = this.config;

    this.ctx.fillStyle = backgroundColor;
    this.ctx.fillRect(0, 0, width, height);

    if (this.data.length < 2) {
      this.drawPlaceholder();
      return;
    }

    const chartWidth = width - margin.left - margin.right;
    const chartHeight = height - margin.top - margin.bottom;

    if (this.config.showGrid) {
      this.drawGrid(chartWidth, chartHeight);
    }

    this.drawAxes(chartWidth, chartHeight);
    this.drawProfile(chartWidth, chartHeight);

    if (this.config.showPoints) {
      this.drawDataPoints(chartWidth, chartHeight);
    }

    if (this.config.showSlopeLegend) {
      this.drawSlopeLegend(chartWidth, chartHeight);
    }
  }

  private drawGrid(width: number, height: number): void {
    const { margin } = this.config;
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    this.ctx.lineWidth = 1;

    const gridLines = 5;

    for (let i = 0; i <= gridLines; i++) {
      const y = margin.top + (height / gridLines) * i;
      this.ctx.beginPath();
      this.ctx.moveTo(margin.left, y);
      this.ctx.lineTo(margin.left + width, y);
      this.ctx.stroke();
    }

    for (let i = 0; i <= gridLines; i++) {
      const x = margin.left + (width / gridLines) * i;
      this.ctx.beginPath();
      this.ctx.moveTo(x, margin.top);
      this.ctx.lineTo(x, margin.top + height);
      this.ctx.stroke();
    }
  }

  private drawAxes(width: number, height: number): void {
    const { margin } = this.config;
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    this.ctx.lineWidth = 2;

    this.ctx.beginPath();
    this.ctx.moveTo(margin.left, margin.top);
    this.ctx.lineTo(margin.left, margin.top + height);
    this.ctx.lineTo(margin.left + width, margin.top + height);
    this.ctx.stroke();

    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
    this.ctx.font = '12px sans-serif';
    this.ctx.textAlign = 'right';

    const elevRange = this.maxElevation - this.minElevation;
    for (let i = 0; i <= 5; i++) {
      const elev = this.minElevation + (elevRange / 5) * i;
      const y = margin.top + height - (height / 5) * i;
      this.ctx.fillText(`${Math.round(elev)}m`, margin.left - 5, y + 4);
    }

    this.ctx.textAlign = 'center';
    for (let i = 0; i <= 5; i++) {
      const dist = (this.totalDistance / 5) * i;
      const x = margin.left + (width / 5) * i;
      const label = dist >= 1000
        ? `${(dist / 1000).toFixed(1)}km`
        : `${Math.round(dist)}m`;
      this.ctx.fillText(label, x, margin.top + height + 20);
    }

    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    this.ctx.font = '14px sans-serif';
    this.ctx.save();
    this.ctx.translate(15, margin.top + height / 2);
    this.ctx.rotate(-Math.PI / 2);
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Elevation (m)', 0, 0);
    this.ctx.restore();

    this.ctx.fillText('Distance', margin.left + width / 2, margin.top + height + 35);
  }

  private drawProfile(width: number, height: number): void {
    const { margin, color, showSlopeColors } = this.config;

    if (this.data.length < 2) return;

    const elevRange = this.maxElevation - this.minElevation || 1;
    const distRange = this.totalDistance || 1;

    if (showSlopeColors && this.data.some(p => p.slopeAngle !== undefined)) {
      for (let i = 1; i < this.data.length; i++) {
        const p1 = this.data[i - 1];
        const p2 = this.data[i];

        const x1 = margin.left + (p1.distance / distRange) * width;
        const y1 = margin.top + height - ((p1.elevation - this.minElevation) / elevRange) * height;
        const x2 = margin.left + (p2.distance / distRange) * width;
        const y2 = margin.top + height - ((p2.elevation - this.minElevation) / elevRange) * height;

        const slopeAngle = p2.slopeAngle !== undefined ? p2.slopeAngle : 0;
        const segmentColor = this.getSlopeColor(slopeAngle);

        this.ctx.fillStyle = segmentColor + '60';
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x2, y2);
        this.ctx.lineTo(x2, margin.top + height);
        this.ctx.lineTo(x1, margin.top + height);
        this.ctx.closePath();
        this.ctx.fill();

        this.ctx.strokeStyle = segmentColor;
        this.ctx.lineWidth = 3;
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x2, y2);
        this.ctx.stroke();
      }
    } else {
      this.ctx.beginPath();
      this.ctx.moveTo(
        margin.left + (this.data[0].distance / distRange) * width,
        margin.top + height - ((this.data[0].elevation - this.minElevation) / elevRange) * height
      );

      for (let i = 1; i < this.data.length; i++) {
        const x = margin.left + (this.data[i].distance / distRange) * width;
        const y = margin.top + height - ((this.data[i].elevation - this.minElevation) / elevRange) * height;
        this.ctx.lineTo(x, y);
      }

      this.ctx.lineTo(margin.left + width, margin.top + height);
      this.ctx.lineTo(margin.left, margin.top + height);
      this.ctx.closePath();

      const gradient = this.ctx.createLinearGradient(0, margin.top, 0, margin.top + height);
      gradient.addColorStop(0, color + '80');
      gradient.addColorStop(1, color + '20');
      this.ctx.fillStyle = gradient;
      this.ctx.fill();

      this.ctx.beginPath();
      this.ctx.moveTo(
        margin.left + (this.data[0].distance / distRange) * width,
        margin.top + height - ((this.data[0].elevation - this.minElevation) / elevRange) * height
      );

      for (let i = 1; i < this.data.length; i++) {
        const x = margin.left + (this.data[i].distance / distRange) * width;
        const y = margin.top + height - ((this.data[i].elevation - this.minElevation) / elevRange) * height;
        this.ctx.lineTo(x, y);
      }

      this.ctx.strokeStyle = color;
      this.ctx.lineWidth = 2;
      this.ctx.stroke();
    }
  }

  private drawDataPoints(width: number, height: number): void {
    const { margin } = this.config;

    if (this.data.length === 0) return;

    const elevRange = this.maxElevation - this.minElevation || 1;
    const distRange = this.totalDistance || 1;

    for (const point of this.data) {
      const x = margin.left + (point.distance / distRange) * width;
      const y = margin.top + height - ((point.elevation - this.minElevation) / elevRange) * height;
      
      const pointColor = point.slopeAngle !== undefined && this.config.showSlopeColors
        ? this.getSlopeColor(point.slopeAngle)
        : this.config.color;

      this.ctx.fillStyle = pointColor;
      this.ctx.beginPath();
      this.ctx.arc(x, y, 4, 0, Math.PI * 2);
      this.ctx.fill();

      this.ctx.strokeStyle = '#ffffff';
      this.ctx.lineWidth = 1;
      this.ctx.stroke();
    }
  }

  private drawSlopeLegend(width: number, height: number): void {
    const { margin, slopeColors } = this.config;

    const legendX = margin.left + width + 15;
    const legendY = margin.top;
    const legendWidth = 20;
    const legendHeight = height;

    const gradient = this.ctx.createLinearGradient(0, legendY, 0, legendY + legendHeight);
    
    for (let i = 0; i < slopeColors.length; i++) {
      const t = i / (slopeColors.length - 1);
      gradient.addColorStop(t, slopeColors[i].color);
    }

    this.ctx.fillStyle = gradient;
    this.ctx.fillRect(legendX, legendY, legendWidth, legendHeight);

    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    this.ctx.lineWidth = 1;
    this.ctx.strokeRect(legendX, legendY, legendWidth, legendHeight);

    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    this.ctx.font = '10px sans-serif';
    this.ctx.textAlign = 'left';

    const maxAngle = Math.max(this.maxSlopeAngle, 45);
    for (let i = 0; i <= 5; i++) {
      const angle = (maxAngle / 5) * i;
      const y = legendY + legendHeight - (legendHeight / 5) * i;
      this.ctx.fillText(`${Math.round(angle)}°`, legendX + legendWidth + 5, y + 3);
    }

    this.ctx.save();
    this.ctx.translate(legendX + legendWidth + 30, legendY + legendHeight / 2);
    this.ctx.rotate(-Math.PI / 2);
    this.ctx.textAlign = 'center';
    this.ctx.font = '11px sans-serif';
    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    this.ctx.fillText('Slope', 0, 0);
    this.ctx.restore();
  }

  private drawPlaceholder(): void {
    const { width, height } = this.config;
    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    this.ctx.font = '16px sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Draw a line on the map to view elevation profile', width / 2, height / 2);
  }

  resize(width: number, height: number): void {
    this.canvas.width = width;
    this.canvas.height = height;
    this.config.width = width;
    this.config.height = height;
    this.render();
  }

  getMaxSlopeAngle(): number {
    return this.maxSlopeAngle;
  }

  getAverageSlope(): number {
    if (this.data.length < 2) return 0;
    const slopes = this.data.filter(p => p.slopeAngle !== undefined).map(p => Math.abs(p.slopeAngle!));
    return slopes.length > 0 ? slopes.reduce((a, b) => a + b, 0) / slopes.length : 0;
  }
}
