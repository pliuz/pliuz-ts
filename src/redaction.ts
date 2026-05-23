/**
 * Field-level redaction applied client-side BEFORE sending to Pliuz.
 *
 * Non-negotiable architectural decision: sensitive fields (PII, secrets, PHI)
 * must never leave the caller's process in plaintext. The SDK applies
 * redaction on the client side, transmits the redacted payload, and the
 * backend never sees the raw values.
 *
 * ## Path syntax
 *
 *   "customer.ssn"          → payload.customer.ssn
 *   "items[*].card_number"  → every item's card_number
 *   "headers.authorization" → payload.headers.authorization
 *
 * Limitations (intentional — keep the surface tiny):
 * - No JSONPath wildcards beyond `[*]`
 * - No filter expressions
 * - Missing keys are silently ignored
 */

export const REDACTED_PLACEHOLDER = '<redacted>' as const

type PathSegment = { key: string; isArrayWildcard: boolean }

/**
 * Returns a deep copy of `payload` with values at `paths` replaced by
 * `REDACTED_PLACEHOLDER`. Does not mutate the input.
 *
 * @example
 *   applyRedaction({ customer: { ssn: '123-45-6789' } }, ['customer.ssn'])
 *   // → { customer: { ssn: '<redacted>' } }
 */
export function applyRedaction<T extends Record<string, unknown>>(
  payload: T,
  paths: readonly string[] | null | undefined,
): T {
  if (!paths || paths.length === 0) {
    return deepClone(payload)
  }
  const result = deepClone(payload)
  for (const path of paths) {
    redactPath(result as Record<string, unknown>, parsePath(path))
  }
  return result
}

// ---------------------------------------------------------------------------
// Internal
// ---------------------------------------------------------------------------

function parsePath(path: string): PathSegment[] {
  if (!path) {
    throw new Error('redaction path cannot be empty')
  }

  const segments: PathSegment[] = []
  for (const raw of path.split('.')) {
    if (raw.endsWith('[*]')) {
      const key = raw.slice(0, -3)
      if (!key) {
        throw new Error(`redaction path segment before [*] cannot be empty: ${path}`)
      }
      segments.push({ key, isArrayWildcard: true })
    } else if (raw.includes('[') || raw.includes(']')) {
      throw new Error(`unsupported redaction syntax in '${path}' — only [*] is allowed`)
    } else {
      if (!raw) {
        throw new Error(`redaction path has empty segment: ${path}`)
      }
      segments.push({ key: raw, isArrayWildcard: false })
    }
  }
  return segments
}

function redactPath(node: unknown, segments: PathSegment[]): void {
  if (segments.length === 0) return
  if (!isPlainObject(node)) return

  const [head, ...rest] = segments
  if (!head) return
  const { key, isArrayWildcard } = head
  if (!(key in node)) return

  if (isArrayWildcard) {
    const target = node[key]
    if (!Array.isArray(target)) return
    if (rest.length === 0) {
      node[key] = target.map(() => REDACTED_PLACEHOLDER)
      return
    }
    for (const item of target) {
      redactPath(item, rest)
    }
  } else {
    if (rest.length === 0) {
      node[key] = REDACTED_PLACEHOLDER
    } else {
      redactPath(node[key], rest)
    }
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function deepClone<T>(v: T): T {
  // Prefer structuredClone when available (Node 17+). Falls back to JSON
  // for environments without it (e.g. some bundler test setups).
  if (typeof structuredClone === 'function') {
    return structuredClone(v)
  }
  return JSON.parse(JSON.stringify(v)) as T
}
