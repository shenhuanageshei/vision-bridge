/**
 * vision-bridge 本地代理请求改写。
 *
 * 纯函数，不依赖网络：describe 由调用方注入。支持 Responses API（input）与
 * Chat Completions（messages）。只对最后一条用户消息里的图片编号「图1..图N」，
 * 其余位置的图片替换为「历史图片」描述。
 */

export interface DescribeImage {
  (mimeType: string, data: string, focus: string): Promise<string>
}

export interface RewriteOptions {
  /** 单条用户消息中参与编号的图片上限（默认 10） */
  maxImages?: number
  /** 单张图片大小上限，字节（默认 10MB） */
  maxImageBytes?: number
}

export interface ImageRef {
  container: unknown[]
  index: number
  part: Record<string, unknown>
  mimeType: string
  data: string
  /** 是否位于最后一条用户消息中（只有这里的图片参与 图N 编号） */
  numbered: boolean
  order: number
}

export interface RewriteResult {
  body: Buffer
  replaced: number
}

const DATA_URL_RE = /^data:(image\/[A-Za-z0-9.+-]+);base64,([\s\S]+)$/

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function imageUrlOf(part: Record<string, unknown>): unknown {
  const url = part.image_url ?? part.url
  return isRecord(url) ? url.url : url
}

export function decodeDataUrl(url: unknown): { mimeType: string; data: string } | null {
  if (typeof url !== 'string') return null
  const m = DATA_URL_RE.exec(url)
  if (!m) return null
  return { mimeType: m[1], data: m[2] }
}

function isImagePart(v: unknown): v is Record<string, unknown> {
  if (!isRecord(v)) return false
  const type = v.type
  if (type !== 'input_image' && type !== 'image_url') return false
  return typeof imageUrlOf(v) === 'string'
}

function isUserItem(item: unknown): boolean {
  if (!isRecord(item)) return false
  if (item.role === 'user' && Array.isArray(item.content)) return true
  return item.type === 'message' && item.role === 'user' && Array.isArray(item.content)
}

/** 找到最后一条用户消息的 content 数组（Responses 或 Chat），不存在则 null。 */
export function lastUserContent(payload: Record<string, unknown>): unknown[] | null {
  if (Array.isArray(payload.input)) {
    for (let i = payload.input.length - 1; i >= 0; i--) {
      const item = payload.input[i]
      if (isUserItem(item)) return item.content as unknown[]
    }
    return null
  }
  if (Array.isArray(payload.messages)) {
    for (let i = payload.messages.length - 1; i >= 0; i--) {
      const msg = payload.messages[i]
      if (isRecord(msg) && msg.role === 'user' && Array.isArray(msg.content)) {
        return msg.content as unknown[]
      }
    }
  }
  return null
}

/** 按出现顺序收集请求体中的所有图片块。 */
export function collectImageRefs(payload: Record<string, unknown>): ImageRef[] {
  const refs: ImageRef[] = []
  const numberedContent = lastUserContent(payload)
  let order = 0

  const visit = (value: unknown, container?: unknown[]): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, value)
      return
    }
    if (isRecord(value)) {
      if (container && isImagePart(value)) {
        const dec = decodeDataUrl(imageUrlOf(value))
        if (dec) {
          refs.push({
            container,
            index: container.indexOf(value),
            part: value,
            mimeType: dec.mimeType,
            data: dec.data,
            numbered: container === numberedContent,
            order: order++,
          })
        }
      }
      for (const v of Object.values(value)) visit(v)
    }
  }

  visit(payload)
  return refs
}

/** 最后一条用户消息中的纯文本（作为视觉模型 focus）。 */
export function focusOf(payload: Record<string, unknown>): string {
  const content = lastUserContent(payload)
  if (!content) return ''
  return content
    .filter(isRecord)
    .filter(p => (p.type === 'text' || p.type === 'input_text') && typeof p.text === 'string')
    .map(p => String(p.text))
    .join(' ')
    .trim()
}

function replacementType(payload: Record<string, unknown>): 'input_text' | 'text' {
  return Array.isArray(payload.input) ? 'input_text' : 'text'
}

export async function rewriteBody(
  body: Buffer,
  describe: DescribeImage,
  opts: RewriteOptions = {},
): Promise<RewriteResult> {
  const maxImages = opts.maxImages ?? 10
  const maxImageBytes = opts.maxImageBytes ?? 10 * 1024 * 1024

  let payload: unknown
  try {
    payload = JSON.parse(body.toString('utf-8'))
  } catch {
    return { body, replaced: 0 }
  }
  if (!isRecord(payload)) return { body, replaced: 0 }

  const refs = collectImageRefs(payload).sort((a, b) => a.order - b.order)
  if (refs.length === 0) return { body, replaced: 0 }

  const focus = focusOf(payload)
  const type = replacementType(payload)
  let numbered = 0
  let replaced = 0

  for (const ref of refs) {
    const bytes = Math.floor((ref.data.length * 3) / 4)
    let label: string
    let text: string

    if (ref.numbered) {
      numbered++
      label = `图${numbered}`
      if (numbered > maxImages) {
        text = `（${label}超出单次上限 ${maxImages} 张，未描述）`
      } else if (bytes > maxImageBytes) {
        text = `（${label}超出大小上限，未描述）`
      } else {
        try {
          const note = await describe(ref.mimeType, ref.data, focus)
          text = `[${label}] ${note}`
        } catch (err) {
          text = `（${label}分析失败：${err instanceof Error ? err.message : String(err)}）`
        }
      }
    } else {
      label = '历史图片'
      if (bytes > maxImageBytes) {
        text = `（${label}超出大小上限，未描述）`
      } else {
        try {
          const note = await describe(ref.mimeType, ref.data, focus)
          text = `[${label}] ${note}`
        } catch (err) {
          text = `（${label}分析失败：${err instanceof Error ? err.message : String(err)}）`
        }
      }
    }

    ref.container[ref.index] = { type, text }
    replaced++
  }

  if (replaced === 0) return { body, replaced }
  return { body: Buffer.from(JSON.stringify(payload)), replaced }
}
