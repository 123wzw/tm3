# 地理空间可视化系统 (Geospatial Visualization System)

基于 WebGPU + Fastify 的高性能地理空间可视化系统，支持全球 10 米分辨率 DEM 数据实时渲染。

## 技术架构

### 前端
- **Vanilla TypeScript** - 纯 TypeScript 实现，无框架依赖
- **WebGPU** - 现代 GPU 渲染 API，支持 Compute Shader
- **Compute Shader LOD** - 基于屏幕空间误差的动态 LOD 计算
- **gl-matrix** - 高性能 3D 数学库

### 后端
- **Node.js + Fastify** - 高性能 HTTP/2 服务器
- **Draco 压缩** - Google Draco 几何压缩库
- **Piscina 线程池** - Worker Threads 并行压缩
- **PostGIS** - 空间数据库支持
- **NDJSON 流式响应** - 大数据量渐进式渲染

## 项目结构

```
├── frontend/                    # 前端代码
│   ├── src/
│   │   ├── terrain-engine/      # WebGPU 地形渲染引擎
│   │   │   ├── types.ts         # 类型定义
│   │   │   ├── WebGPUContext.ts # WebGPU 上下文管理
│   │   │   ├── Camera.ts        # 相机控制器
│   │   │   ├── LODComputer.ts   # LOD 计算着色器
│   │   │   ├── TerrainRenderer.ts # 地形渲染器
│   │   │   └── shaders/         # WGSL 着色器
│   │   ├── tile-manager/        # 瓦片调度管理器
│   │   │   ├── TileCache.ts     # 瓦片缓存
│   │   │   ├── TileFetcher.ts   # 瓦片获取器 (HTTP/2 Push)
│   │   │   ├── TileScheduler.ts # 请求调度器
│   │   │   └── TileManager.ts   # 主管理器
│   │   ├── profile-analyzer/    # 剖面分析模块
│   │   │   ├── ProfileService.ts # 剖面服务
│   │   │   ├── ProfileChart.ts  # 剖面图表渲染
│   │   │   └── ProfileLineTool.ts # 剖面画线工具
│   │   └── main.ts              # 应用入口
│   ├── index.html               # HTML 入口
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── backend/                     # 后端代码
│   ├── src/
│   │   ├── tile-server/         # 几何瓦片服务
│   │   │   ├── TilePyramid.ts   # 瓦片金字塔
│   │   │   └── TileServer.ts    # 瓦片服务器
│   │   ├── elevation-service/   # 高程查询服务
│   │   │   ├── ElevationService.ts # 高程服务
│   │   │   └── ElevationRoutes.ts # 路由
│   │   ├── compression-worker/  # Draco 压缩线程池
│   │   │   ├── DracoCompressor.ts # Draco 编解码器
│   │   │   └── CompressionPool.ts # 线程池
│   │   ├── hgt/                 # HGT 格式解析
│   │   │   └── HGTParser.ts     # RLE 压缩/解压
│   │   ├── types.ts             # 共享类型
│   │   └── index.ts             # 服务入口
│   ├── package.json
│   ├── tsconfig.json
│   └── .env.example
└── package.json                 # 根工作区配置
```

## 快速开始

### 环境要求
- Node.js >= 18.0.0
- Chrome/Edge >= 113 (支持 WebGPU)
- PostgreSQL + PostGIS (可选，用于真实 DEM 数据)

### 安装依赖
```bash
npm install
```

### 开发模式

启动后端服务：
```bash
cd backend
npm run dev
```

启动前端开发服务器：
```bash
cd frontend
npm run dev
```

### 构建生产版本
```bash
npm run build
```

## 核心功能

### 1. WebGPU 地形渲染
- Compute Shader 实时 LOD 计算
- 基于屏幕空间误差的 LOD 选择
- 高性能三角形网格渲染
- 法向量光照计算

### 2. 几何瓦片服务
- 自定义二进制瓦片格式 (TILE)
- Draco 几何压缩
- HTTP/2 Server Push 预加载
- 内存+磁盘二级缓存

### 3. 剖面分析
- 交互式画线工具
- 流式 NDJSON 响应
- 实时剖面图渲染
- 多段线支持

### 4. HGT 数据处理
- 标准 SRTM HGT 格式支持
- RLE 行程长度压缩
- 瓦片金字塔生成

## API 接口

### 瓦片服务
- `GET /api/tiles/:lod/:x/:y` - 获取几何瓦片
- `GET /api/tiles/:lod/:x/:y/children` - 获取子瓦片列表
- `GET /api/tiles/stream` - SSE 瓦片推送流

### 高程服务
- `GET /api/elevation/:lon/:lat` - 单点高程查询
- `POST /api/elevation/batch` - 批量高程查询
- `POST /api/elevation/profile` - 高程剖面分析 (支持 NDJSON 流式)

### 系统状态
- `GET /health` - 健康检查

## 配置说明

### 环境变量
```env
PORT=3000                    # 服务端口
HTTP2=false                  # 启用 HTTP/2
SSL=false                    # 启用 HTTPS
MAX_LOD=16                   # 最大瓦片层级
MAX_WORKERS=4                # 压缩线程数
PG_HOST=localhost            # PostGIS 连接
```

## 数据格式

### 瓦片二进制格式
```
| 字段        | 大小   | 说明               |
|------------|--------|--------------------|
| Magic      | 4B     | 0x454C4954 (TILE)  |
| Version    | 1B     | 格式版本号         |
| VertexCount| 4B     | 顶点数量           |
| IndexCount | 4B     | 索引数量           |
| Bounds     | 40B    | 瓦片边界信息       |
| Draco Data | 可变   | Draco 压缩网格数据 |
```

### HGT 扩展格式
支持 RLE 压缩的 .hgt 文件变种，可显著减小文件大小。

## 浏览器兼容性

| 浏览器 | 版本 | WebGPU 支持 |
|--------|------|------------|
| Chrome | 113+ | ✅         |
| Edge   | 113+ | ✅         |
| Safari | 16.4+| ⚠️ 实验性  |
| Firefox| -    | ❌         |

## License

MIT
