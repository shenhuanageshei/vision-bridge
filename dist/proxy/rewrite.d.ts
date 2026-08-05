/**
 * vision-bridge 本地代理请求改写。
 *
 * 纯函数，不依赖网络：describe 由调用方注入。支持 Responses API（input）与
 * Chat Completions（messages）。只对最后一条用户消息里的图片编号「图1..图N」，
 * 其余位置的图片替换为「历史图片」描述。
 */
export interface DescribeImage {
    (mimeType: string, data: string, focus: string): Promise<string>;
}
export interface RewriteOptions {
    /** 单条用户消息中参与编号的图片上限（默认 10） */
    maxImages?: number;
    /** 单张图片大小上限，字节（默认 10MB） */
    maxImageBytes?: number;
}
export interface ImageRef {
    container: unknown[];
    index: number;
    part: Record<string, unknown>;
    mimeType: string;
    data: string;
    /** 是否位于最后一条用户消息中（只有这里的图片参与 图N 编号） */
    numbered: boolean;
    order: number;
}
export interface RewriteResult {
    body: Buffer;
    replaced: number;
}
export declare function decodeDataUrl(url: unknown): {
    mimeType: string;
    data: string;
} | null;
/** 找到最后一条用户消息的 content 数组（Responses 或 Chat），不存在则 null。 */
export declare function lastUserContent(payload: Record<string, unknown>): unknown[] | null;
/** 按出现顺序收集请求体中的所有图片块。 */
export declare function collectImageRefs(payload: Record<string, unknown>): ImageRef[];
/** 最后一条用户消息中的纯文本（作为视觉模型 focus）。 */
export declare function focusOf(payload: Record<string, unknown>): string;
export declare function rewriteBody(body: Buffer, describe: DescribeImage, opts?: RewriteOptions): Promise<RewriteResult>;
//# sourceMappingURL=rewrite.d.ts.map