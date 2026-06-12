/**
 * @pliuz/sdk — human-in-the-loop approval gates for AI agents.
 *
 * Public surface for 0.1.0. The `gated()` wrapper lands in Fase 7.
 */

export { VERSION } from './version.js'
export {
  PliuzClient,
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_RETRIES,
  ENV_API_KEY,
  ENV_BASE_URL,
} from './client.js'
export type { PliuzClientOptions } from './client.js'
export {
  applyRedaction,
  REDACTED_PLACEHOLDER,
} from './redaction.js'
export type {
  ApprovalStatus,
  ExecutionStatus,
  OriginatorType,
  Originator,
  CreateApprovalInput,
  CreateApprovalResponse,
  ApprovalRequest,
  ExecutionInput,
  ExecutionResult,
  ApiErrorBody,
} from './types.js'
export {
  PliuzError,
  PliuzNetworkError,
  PliuzTimeoutError,
  PliuzApiError,
  PliuzValidationError,
  PliuzAuthError,
  PliuzForbiddenError,
  PliuzNotFoundError,
  PliuzConflictError,
  PliuzPolicyError,
  PliuzRateLimitError,
  PliuzServerError,
  PliuzRejectedError,
  PliuzApprovalExpiredError,
  PliuzApprovalTimeoutError,
  PliuzEditNotApplicableError,
  errorForStatus,
} from './errors.js'
export {
  gated,
  DEFAULT_GATED_TIMEOUT_MS,
  DEFAULT_GATED_POLL_INTERVAL_MS,
} from './gated.js'
export type { GatedOptions } from './gated.js'
