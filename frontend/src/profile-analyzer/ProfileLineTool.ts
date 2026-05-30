import { WGS84Point, ProfileLine } from './types';

export class ProfileLineTool {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private isDrawing: boolean = false;
  private currentLine: WGS84Point[] = [];
  private lines: Map<string, ProfileLine> = new Map();
  private onLineComplete: ((line: ProfileLine) => void) | null = null;
  private onLineCancel: (() => void) | null = null;
  private worldToScreen: ((lon: number, lat: number) => { x: number; y: number }) | null = null;
  private screenToWorld: ((x: number, y: number) => { lon: number; lat: number }) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    this.canvas.addEventListener('mousedown', this.handleMouseDown.bind(this));
    this.canvas.addEventListener('mousemove', this.handleMouseMove.bind(this));
    this.canvas.addEventListener('mouseup', this.handleMouseUp.bind(this));
    this.canvas.addEventListener('keydown', this.handleKeyDown.bind(this));
  }

  setWorldToScreen(converter: (lon: number, lat: number) => { x: number; y: number }): void {
    this.worldToScreen = converter;
  }

  setScreenToWorld(converter: (x: number, y: number) => { lon: number; lat: number }): void {
    this.screenToWorld = converter;
  }

  setOnLineComplete(callback: (line: ProfileLine) => void): void {
    this.onLineComplete = callback;
  }

  setOnLineCancel(callback: () => void): void {
    this.onLineCancel = callback;
  }

  private handleMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (!this.screenToWorld) return;

    const { lon, lat } = this.screenToWorld(x, y);

    if (!this.isDrawing) {
      this.isDrawing = true;
      this.currentLine = [{ lon, lat }];
    } else {
      this.currentLine.push({ lon, lat });
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.isDrawing || !this.screenToWorld) return;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const { lon, lat } = this.screenToWorld(x, y);

    this.draw();

    if (this.currentLine.length > 0 && this.worldToScreen) {
      const lastPoint = this.currentLine[this.currentLine.length - 1];
      const lastScreen = this.worldToScreen(lastPoint.lon, lastPoint.lat);

      this.ctx.strokeStyle = 'rgba(59, 130, 246, 0.8)';
      this.ctx.lineWidth = 2;
      this.ctx.setLineDash([5, 5]);
      this.ctx.beginPath();
      this.ctx.moveTo(lastScreen.x, lastScreen.y);
      this.ctx.lineTo(x, y);
      this.ctx.stroke();
      this.ctx.setLineDash([]);
    }
  }

  private handleMouseUp(e: MouseEvent): void {
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && this.isDrawing && this.currentLine.length >= 2) {
      this.completeLine();
    } else if (e.key === 'Escape') {
      this.cancelLine();
    }
  }

  private completeLine(): void {
    if (this.currentLine.length < 2) return;

    const line: ProfileLine = {
      id: this.generateId(),
      start: this.currentLine[0],
      end: this.currentLine[this.currentLine.length - 1],
      waypoints: this.currentLine.slice(1, -1)
    };

    this.lines.set(line.id, line);
    this.isDrawing = false;
    this.currentLine = [];

    this.onLineComplete?.(line);
    this.draw();
  }

  private cancelLine(): void {
    this.isDrawing = false;
    this.currentLine = [];
    this.onLineCancel?.();
    this.draw();
  }

  private generateId(): string {
    return `line_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  draw(): void {
    if (!this.worldToScreen) return;

    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    for (const line of this.lines.values()) {
      this.drawLine([line.start, ...line.waypoints, line.end], 'rgba(59, 130, 246, 1)');
    }

    if (this.currentLine.length > 0) {
      this.drawLine(this.currentLine, 'rgba(239, 68, 68, 1)');

      for (const point of this.currentLine) {
        const screen = this.worldToScreen(point.lon, point.lat);
        this.ctx.fillStyle = '#ef4444';
        this.ctx.beginPath();
        this.ctx.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
        this.ctx.fill();
      }
    }
  }

  private drawLine(points: WGS84Point[], color: string): void {
    if (points.length < 2 || !this.worldToScreen) return;

    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = 3;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';

    this.ctx.beginPath();
    const first = this.worldToScreen(points[0].lon, points[0].lat);
    this.ctx.moveTo(first.x, first.y);

    for (let i = 1; i < points.length; i++) {
      const p = this.worldToScreen(points[i].lon, points[i].lat);
      this.ctx.lineTo(p.x, p.y);
    }

    this.ctx.stroke();
  }

  startDrawing(): void {
    this.isDrawing = false;
    this.currentLine = [];
  }

  stopDrawing(): void {
    this.isDrawing = false;
    this.currentLine = [];
    this.draw();
  }

  clearLines(): void {
    this.lines.clear();
    this.currentLine = [];
    this.isDrawing = false;
    this.draw();
  }

  removeLine(id: string): boolean {
    return this.lines.delete(id);
  }

  getLine(id: string): ProfileLine | undefined {
    return this.lines.get(id);
  }

  getAllLines(): ProfileLine[] {
    return Array.from(this.lines.values());
  }

  destroy(): void {
    this.canvas.removeEventListener('mousedown', this.handleMouseDown.bind(this));
    this.canvas.removeEventListener('mousemove', this.handleMouseMove.bind(this));
    this.canvas.removeEventListener('mouseup', this.handleMouseUp.bind(this));
    this.canvas.removeEventListener('keydown', this.handleKeyDown.bind(this));
  }
}
