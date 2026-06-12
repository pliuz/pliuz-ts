/**
 * Error hierarchy for the Pliuz SDK.
 *
 * All exceptions extend `PliuzError`. HTTP-level failures use `PliuzApiError`
 * subclasses keyed by status code, so callers can do narrow `instanceof` checks:
 *
 * ```ts
 * try {
 *   await pliuz.createApproval(...)
 * } catch (e) {
 *   if (e instanceof PliuzAuthError) {
 *     // refresh API key
 *   } else if (e instanceof PliuzPolicyError) {
 *     // no policy matched — define a catch-all
 *   } else if (e instanceof PliuzApiError) {
 *     // other 4xx/5xx
 *   }
 *   throw e
 * }
 * ```
 */

export class PliuzError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PliuzError'
    // Maintain proper prototype chain for `instanceof` after transpile (CJS target)
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzNetworkError extends PliuzError {
  constructor(message: string, public override readonly cause?: unknown) {
    super(message)
    this.name = 'PliuzNetworkError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzTimeoutError extends PliuzError {
  constructor(message: string) {
    super(message)
    this.name = 'PliuzTimeoutError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzApiError extends PliuzError {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'PliuzApiError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzValidationError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzValidationError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzAuthError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzAuthError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzForbiddenError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzForbiddenError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzNotFoundError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzNotFoundError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzConflictError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzConflictError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzPolicyError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzPolicyError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzRateLimitError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzRateLimitError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzServerError extends PliuzApiError {
  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(statusCode, errorCode, message, details)
    this.name = 'PliuzServerError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

// ---------------------------------------------------------------------------
// gated() lifecycle errors — raised by the wrapper, NOT by direct client calls.
// ---------------------------------------------------------------------------

export class PliuzRejectedError extends PliuzError {
  constructor(public readonly approvalId: string, public readonly reason: string | null) {
    const msg = reason
      ? `approval ${approvalId} was rejected: ${reason}`
      : `approval ${approvalId} was rejected`
    super(msg)
    this.name = 'PliuzRejectedError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzApprovalExpiredError extends PliuzError {
  constructor(public readonly approvalId: string) {
    super(`approval ${approvalId} expired before a human decided`)
    this.name = 'PliuzApprovalExpiredError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class PliuzApprovalTimeoutError extends PliuzError {
  constructor(public readonly approvalId: string, public readonly timeoutMs: number) {
    super(
      `approval ${approvalId} did not resolve within ${timeoutMs}ms ` +
        '(SDK polling timeout — approval may still be pending server-side)',
    )
    this.name = 'PliuzApprovalTimeoutError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * A human approved with EDITED args (action='edit') but the SDK cannot map
 * `final_args` back onto the wrapped function's parameters. The SDK refuses
 * to execute the ORIGINAL (unapproved) args — that would make the audit
 * trail lie about what was approved vs executed. Carries `finalArgs` so the
 * caller can apply the edit manually, or pass an `applyFinalArgs` mapper in
 * GatedOptions to handle edits automatically.
 */
export class PliuzEditNotApplicableError extends PliuzError {
  constructor(
    public readonly approvalId: string,
    public readonly finalArgs: Record<string, unknown>,
  ) {
    super(
      `approval ${approvalId} was approved with edited args, but they cannot be ` +
        'mapped back to the wrapped function (custom toolArgs mapper without ' +
        'applyFinalArgs, or incompatible shape) — refusing to execute the ' +
        'original (unapproved) args. Apply e.finalArgs manually.',
    )
    this.name = 'PliuzEditNotApplicableError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

const STATUS_TO_ERROR: Record<number, new (s: number, c: string, m: string, d?: Record<string, unknown>) => PliuzApiError> = {
  400: PliuzValidationError,
  401: PliuzAuthError,
  403: PliuzForbiddenError,
  404: PliuzNotFoundError,
  409: PliuzConflictError,
  422: PliuzPolicyError,
  429: PliuzRateLimitError,
}

export function errorForStatus(
  statusCode: number,
  errorCode: string,
  message: string,
  details?: Record<string, unknown>,
): PliuzApiError {
  if (statusCode >= 500 && statusCode < 600) {
    return new PliuzServerError(statusCode, errorCode, message, details)
  }
  const Cls = STATUS_TO_ERROR[statusCode] ?? PliuzApiError
  return new Cls(statusCode, errorCode, message, details)
}
