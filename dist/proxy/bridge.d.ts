/**
 * vision-bridge 本地代理 —— 视觉模型桥接。
 * 从环境变量构建 VisionBridge（复用 .env 与持久缓存），提供单图描述入口。
 */
import { VisionBridge } from '../index.js';
export declare function createVisionBridge(): VisionBridge;
export declare function describeImage(bridge: VisionBridge, mimeType: string, data: string, focus: string): Promise<string>;
//# sourceMappingURL=bridge.d.ts.map