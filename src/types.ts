/**
 * TypeScript types mirroring the Pliuz HTTP API contract.
 *
 * Source of truth: api-spec/openapi.yaml (generated from Zod schemas
 * in src/features/approvals/types.ts on the backend).
 *
 * snake_case is intentional — the Pliuz API is snake_case end-to-end,
 * and using camelCase on the SDK would force a translation layer for
 * every request/response. The SDK keeps the wire shape verbatim.
 */

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired'

export type ExecutionStatus = 'success' | 'error'

export type OriginatorType = 'user' | 'cron' | 'system'

export interface Originator {
  type: OriginatorType
  id?: string | null
}

// ---------------------------------------------------------------------------
// Create approval
// ---------------------------------------------------------------------------

export interface CreateApprovalInput {
  tool_name: string
  tool_args: Record<string, unknown>
  context_messages?: readonly string[] | null
  originator?: Originator
  session_id?: string | null
  client_metadata?: Record<string, unknown> | null
  idempotency_key?: string | null
}

export interface CreateApprovalResponse {
  id: string
  status: ApprovalStatus
  expires_at: string | null
  matched_policy_id: string | null
  is_replay: boolean
  message: string
}

// ---------------------------------------------------------------------------
// Full approval resource
// ---------------------------------------------------------------------------

export interface ApprovalRequest {
  id: string
  tenant_id: string
  agent_id: string
  tool_id: string | null
  tool_name: string
  tool_args: Record<string, unknown>
  final_args: Record<string, unknown> | null
  context_messages: readonly string[] | null
  originator: Originator
  session_id: string | null
  client_metadata: Record<string, unknown> | null
  idempotency_key: string | null
  status: ApprovalStatus
  matched_policy_id: string | null
  approver_user_id: string | null
  decision_reason: string | null
  expires_at: string | null
  decided_at: string | null
  execution_status: ExecutionStatus | null
  execution_reported_at: string | null
  created_at: string
}

// ---------------------------------------------------------------------------
// Execution report
// ---------------------------------------------------------------------------

export interface ExecutionInput {
  status: ExecutionStatus
  error?: string | null
  latency_ms?: number | null
  target_response_excerpt?: string | null
}

export interface ExecutionResult {
  approval_id: string
  execution_status: ExecutionStatus
  reported_at: string
  event_seq: number
}

// ---------------------------------------------------------------------------
// API error envelope (mirrors `toErrorResponse` in src/shared/lib/api-error.ts)
// ---------------------------------------------------------------------------

export interface ApiErrorBody {
  error: string
  message: string
  details?: Record<string, unknown>
}
